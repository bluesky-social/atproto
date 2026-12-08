import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { launch } from 'puppeteer'
import { assert, describe, expect, vi } from 'vitest'
import { TestPds } from '@atproto/dev-env'
import { middleware as oauthClientAssetsMiddleware } from '@atproto/oauth-client-browser-example/server'
import { networkTest } from './_fixtures.js'
import { PageHelper } from './_puppeteer.js'

const it = networkTest
  .extend('browser', { scope: 'file' }, async ({}, { onCleanup }) => {
    const browser = await launch({
      browser: 'chrome', // "firefox"

      // For debugging:
      // headless: false,
      // devtools: true,
      // slowMo: 25,
    })
    onCleanup(() => browser.close())
    return browser
  })
  // Catch-all: never actually deliver, but keep recording calls. Per-test
  // spies on the individual mailer methods stay un-stubbed, so the real
  // template still renders into the call this records.
  .extend(
    'sendMailMock',
    { scope: 'file', auto: true },
    ({ network }, { onCleanup }) => {
      const sendMailMock = vi
        .spyOn(network.pds.ctx.mailer.transporter, 'sendMail')
        .mockImplementation(async () => {})
      onCleanup(() => sendMailMock.mockRestore())
      return sendMailMock
    },
  )
  // The tests use these accounts through the browser, rather than through
  // `sc`, hence `auto`.
  .extend('accounts', { scope: 'file', auto: true }, async ({ network }) => {
    const sc = network.getSeedClient()

    await sc.createAccount('alice', {
      email: 'alice@test.com',
      handle: 'alice.test',
      password: 'alice-pass',
    })

    // jane signs in with email 2FA
    const jane = await sc.createAccount('jane', {
      email: 'jane@test.com',
      handle: 'jane.test',
      password: 'jane-pass',
    })

    const confirmationToken =
      await network.pds.ctx.accountManager.createEmailToken(
        jane.did,
        'confirm_email',
      )

    await network.pds.ctx.accountManager.confirmEmail(
      jane.did,
      jane.email,
      confirmationToken,
    )

    await network.pds.ctx.accountManager.enableEmailAuthFactor({
      did: jane.did,
    })

    // carol authorizes access to every space
    await sc.createAccount('carol', {
      email: 'carol@test.com',
      handle: 'carol.test',
      password: 'carol-pass',
    })
  })
  // The example OAuth client, served for the network
  .extend('appUrl', { scope: 'file' }, async ({ network }, { onCleanup }) => {
    await using stack = new AsyncDisposableStack()
    const server = stack.use(createServer(oauthClientAssetsMiddleware))
    stack.defer(() => server.closeAllConnections())
    await once(server.listen(0), 'listening')

    const { port } = server.address() as AddressInfo

    const appConfig: Record<string, string | undefined> = {
      bsky_api_did: network.bsky.serverDid,
      plc_directory_url: network.plc.url,
      pds_operator_url: network.pds.url,
      handle_resolver: network.pds.url,
      env: 'test',
      scope: `account:email identity:* repo:*`,
    }

    const cleanup = stack.move()
    onCleanup(() => cleanup.disposeAsync())
    return `http://127.0.0.1:${port}?${new URLSearchParams(
      Object.entries(appConfig).filter(
        (e): e is [string, string] => e[1] != null,
      ),
    )}`
  })
  // A second PDS, sharing the PLC directory with the first one.
  .extend('otherPds', { scope: 'file' }, async ({ network }, { onCleanup }) => {
    const otherPds = await TestPds.create({ didPlcUrl: network.plc.url })
    onCleanup(() => otherPds.close())
    return otherPds
  })
  // An account on the second PDS.
  .extend('remoteDid', { scope: 'file' }, async ({ otherPds }) => {
    const { data } = await otherPds.getAgent().createAccount({
      email: 'remote@test.com',
      handle: 'remote.test',
      password: 'remote-pass',
    })
    return data.did
  })
  // A fresh browser context for each test that uses it, so that nothing the
  // tests before it remembered on the device (alice's session) changes which
  // screens show up, and nothing done in it leaks into later tests.
  .extend('context', async ({ browser }, { onCleanup }) => {
    const context = await browser.createBrowserContext()
    onCleanup(() => context.close())
    return context
  })

describe('oauth', () => {
  // @NOTE We are using another language than "en" as default language to
  // test the language negotiation.
  const languages = ['fr-BE', 'fr', 'en-US', 'en']

  it.beforeEach(({ sendMailMock }) => {
    sendMailMock.mockClear()
  })

  // This uses prompt=create under the hood:
  it('Allows to sign-up through OAuth', async ({
    network,
    browser,
    appUrl,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    await page.navigationClick(`Login with ${new URL(network.pds.url).host}`)

    await page.clickOnText('Créer un nouveau compte')

    await page.assertTitle('Inscription')

    await page.typeInInput('handle', 'bob')

    await page.clickOnText('Suivant')

    await page.typeInInput('email', 'bob@test.com')
    await page.typeInInput('password', 'bob-pass')

    await page.clickOnText('Inscription')

    await page.ensureTextVisibility(
      'Pourrait casser de façon permanente, ou même usurper, votre compte',
    )

    // Full control over the identity must be acknowledged before authorizing.
    await page.clickOn('input[name="acknowledge"]')

    // Make sure the new account is propagated to the PLC directory, allowing
    // the client to resolve the account's did
    await network.processAll()

    await page.navigationClick('Autoriser')

    await page.assertTitle('OAuth Client Example')

    await page.ensureTextVisibility('Token info', 'h2')

    await page.clickOnAriaLabel('User menu')

    await page.clickOnText('Sign out')

    await page.waitForNetworkIdle()
  })

  it('Allows canceling the OAuth flow', async ({
    network,
    browser,
    appUrl,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    await page.navigationClick(`Login with ${new URL(network.pds.url).host}`)

    await page.assertTitle('Se connecter')

    // Cancel the OAuth flow:
    await page.navigationClick('Annuler')

    await page.assertTitle('OAuth Client Example')

    await page.ensureTextVisibility('Login with the Atmosphere', 'h2')

    await page.waitForNetworkIdle()
  })

  it('allows resetting the password', async ({ network, browser, appUrl }) => {
    using sendTemplateMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendResetPassword')
      .mockImplementation(async () => {
        // noop
      })

    await using page = await PageHelper.from(browser, { languages })

    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    const input = await page.typeInInput('identifier', 'alice.test')

    await page.navigationAction(async () => input.press('Enter'))

    await page.assertTitle('Connexion')

    await page.clickOnText('Oublié ?')

    await page.assertTitle('Mot de passe oublié')

    await page.typeInInput('identifier', 'alice@test.com')

    expect(sendTemplateMock).toHaveBeenCalledTimes(0)

    await page.clickOnText('Suivant')

    await page.assertTitle('Réinitialiser le mot de passe')

    expect(sendTemplateMock).toHaveBeenCalledTimes(1)

    const [params] = sendTemplateMock.mock.lastCall!
    expect(params).toEqual({
      handle: 'alice.test',
      locale: 'fr',
      token: expect.any(String),
    })

    await page.typeInInput('token', params.token)

    await page.typeInInput('password', 'alice-new-pass')

    await page.clickOnText('Suivant')

    await page.assertTitle('Mot de passe mis à jour')

    await page.ensureTextVisibility(
      'Vous pouvez maintenant vous connecter avec votre nouveau mot de passe.',
      'p',
    )
  })

  it('restores the reset-password step after a page refresh', async ({
    network,
    browser,
    appUrl,
  }) => {
    using sendTemplateMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendResetPassword')
      .mockImplementation(async () => {
        // noop
      })

    await using page = await PageHelper.from(browser, { languages })

    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    const input = await page.typeInInput('identifier', 'alice.test')

    await page.navigationAction(async () => input.press('Enter'))

    await page.assertTitle('Connexion')

    await page.clickOnText('Oublié ?')

    await page.assertTitle('Mot de passe oublié')

    await page.typeInInput('identifier', 'alice@test.com')

    await page.clickOnText('Suivant')

    await page.assertTitle('Réinitialiser le mot de passe')

    // Refreshing the page must bring the user back to the "confirm" step
    // (the reset code was already emailed), not the initial sign-in view.
    await page.reload()

    await page.assertTitle('Réinitialiser le mot de passe')

    const [params] = sendTemplateMock.mock.lastCall!

    await page.typeInInput('token', params.token)

    // Keep the same password as the previous test so later tests
    // (which sign in with 'alice-new-pass') are unaffected.
    await page.typeInInput('password', 'alice-new-pass')

    await page.clickOnText('Suivant')

    await page.assertTitle('Mot de passe mis à jour')
  })

  it('Allows to sign-in through OAuth', async ({ browser, appUrl }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    const input = await page.typeInInput('identifier', 'alice.test')

    await page.navigationAction(async () => input.press('Enter'))

    await page.assertTitle('Connexion')

    await page.typeInInput('password', 'alice-new-pass')

    // Make sure the phishing reminder is visible
    await page.ensureTextVisibility(
      'Ne saisissez votre mot de passe que sur des sites de confiance.',
    )

    await page.clickOn(
      'label::-p-text(Se souvenir de ce compte sur cet appareil)',
    )

    await page.clickOnText('Se connecter')

    await page.assertTitle('Autoriser')

    await page.clickOn('input[name="acknowledge"]')

    await page.navigationClick('Autoriser')

    await page.assertTitle('OAuth Client Example')

    await page.ensureTextVisibility('Token info', 'h2')

    await page.clickOnAriaLabel('User menu')

    await page.clickOnText('Sign out')

    await page.waitForNetworkIdle()
  })

  it('remembers the session', async ({ browser, appUrl }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    const input = await page.typeInInput('identifier', 'alice.test')

    await page.navigationAction(async () => input.press('Enter'))

    await page.assertTitle('Autoriser')

    await page.clickOn('input[name="acknowledge"]')

    await page.navigationClick('Autoriser')

    await page.assertTitle('OAuth Client Example')

    await page.ensureTextVisibility('Token info', 'h2')

    await page.clickOnAriaLabel('User menu')

    await page.clickOnText('Sign out')

    await page.waitForNetworkIdle()
  })

  it('revokes OAuth sessions on deactivation & requires re-activation on sign-in', async ({
    network,
    browser,
    appUrl,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    // Sign into the client (the device session is remembered, so the flow
    // jumps straight to the consent screen).
    await page.goto(appUrl)

    await page.assertTitle('OAuth Client Example')

    await page.navigationAction(async () => {
      const input = await page.typeInInput('identifier', 'alice.test')
      await input.press('Enter')
    })

    await page.assertTitle('Autoriser')

    await page.clickOn('input[name="acknowledge"]')

    await page.navigationClick('Autoriser')

    await page.assertTitle('OAuth Client Example')

    await page.ensureTextVisibility('Token info', 'h2')

    // While the client page is still open, deactivate the account through
    // the account manager in another page.
    {
      await using accountPage = await PageHelper.from(browser, { languages })

      await accountPage.goto(new URL('/account', network.pds.url))

      await accountPage.assertTitle('Mon compte Atmosphère')

      await accountPage.clickOnText('Compte utilisateur', 'a')

      await accountPage.clickOnText('Désactiver le compte')

      await accountPage.clickOnText('Oui, désactiver')

      await accountPage.waitForNetworkIdle()

      await accountPage.ensureTextVisibility('Réactiver le compte', 'span')

      await network.processAll()
    }

    // Back in the client: deactivation revoked every OAuth session, so
    // refreshing the credentials logs the user out.
    await page.clickOnText('refresh').catch((_err) => {
      // The OAuth app may have refreshed the session on it's own, causing the
      // page to reset before the click is processed, which throws an error.
    })

    await page.waitForNetworkIdle()

    await page.ensureTextVisibility('Login with the Atmosphere', 'h2')

    // Signing back in with the deactivated account asks the user to
    // re-activate it before the flow can proceed.
    // @NOTE The PDS is used directly as issuer (rather than resolving the
    // handle) because handle resolution does not work for deactivated
    // accounts.

    await page.navigationClick(`Login with ${new URL(network.pds.url).host}`)

    // The picker heading carries a line break; match its first line
    await page.ensureTextVisibility('Continuer avec', 'div')

    await page.clickOnText('alice.test', 'span')

    await page.assertTitle('Heureux de vous revoir!')

    await page.ensureTextVisibility('Votre compte est actuellement désactivé.')

    await page.clickOnText('Oui, réactiver mon compte')

    // Deactivation also cleared the authorized clients, so consent is
    // required again.
    await page.assertTitle('Autoriser')

    await page.clickOn('input[name="acknowledge"]')

    await page.navigationClick('Autoriser')

    await page.assertTitle('OAuth Client Example')

    await page.ensureTextVisibility('Token info', 'h2')

    await page.clickOnAriaLabel('User menu')

    await page.clickOnText('Sign out')

    await page.waitForNetworkIdle()
  })

  describe('with 2FA', () => {
    it('Allows to sign-in through OAuth', async ({
      network,
      browser,
      appUrl,
    }) => {
      await using page = await PageHelper.from(browser, { languages })

      await page.goto(appUrl)

      await page.assertTitle('OAuth Client Example')

      const input = await page.typeInInput('identifier', 'jane.test')

      await page.navigationAction(async () => input.press('Enter'))

      await page.assertTitle('Connexion')

      await page.typeInInput('password', 'jane-pass')

      // @NOTE Left un-stubbed on purpose: the real method runs, so the
      // template renders into the (mocked) transport, and the token is read
      // off the call rather than parsed back out of the email body.
      using sendSignInAuthFactorMock = vi.spyOn(
        network.pds.ctx.mailer,
        'sendSignInAuthFactor',
      )

      await page.clickOnText('Se connecter')
      await page.waitForNetworkIdle()

      const [params] = sendSignInAuthFactorMock.mock.lastCall!
      // `locale` proves the negotiated language reached the mailer: only the
      // OAuth sign-in path carries one (createSession declares no locale
      // input), so this is the sole coverage for that wiring.
      expect(params).toEqual({
        handle: 'jane.test',
        locale: 'fr',
        token: expect.any(String),
      })
      const token = params.token

      // Make sure the 2FA field appears:
      await page.ensureTextVisibility('Confirmation 2FA', 'label')
      await page.ensureTextVisibility(
        'Consultez la boîte de réception de j***e@t***m pour y trouver un code de connexion, et saisissez-le ici.',
        'p',
      )

      assert(token, "Expected email confirmation token for Jane's login")
      await page.typeInInput('emailOtp', token)

      await page.clickOnText('Confirmer')

      await page.assertTitle('Autoriser')

      await page.clickOn('input[name="acknowledge"]')

      await page.navigationClick('Autoriser')

      await page.assertTitle('OAuth Client Example')

      await page.ensureTextVisibility('Token info', 'h2')

      await page.clickOnAriaLabel('User menu')

      await page.clickOnText('Sign out')

      await page.waitForNetworkIdle()
    })

    it('Prevents to sign-in through OAuth with invalid OTP', async ({
      network,
      browser,
      appUrl,
    }) => {
      await using page = await PageHelper.from(browser, { languages })

      await page.goto(appUrl)

      await page.assertTitle('OAuth Client Example')

      const input = await page.typeInInput('identifier', 'jane.test')

      await page.navigationAction(async () => input.press('Enter'))

      await page.assertTitle('Connexion')

      await page.typeInInput('password', 'jane-pass')

      // @NOTE Left un-stubbed on purpose: the real method runs, so the
      // template renders into the (mocked) transport, and the token is read
      // off the call rather than parsed back out of the email body.
      using sendSignInAuthFactorMock = vi.spyOn(
        network.pds.ctx.mailer,
        'sendSignInAuthFactor',
      )

      await page.clickOnText('Se connecter')
      await page.waitForNetworkIdle()

      const [params] = sendSignInAuthFactorMock.mock.lastCall!
      // `locale` proves the negotiated language reached the mailer: only the
      // OAuth sign-in path carries one (createSession declares no locale
      // input), so this is the sole coverage for that wiring.
      expect(params).toEqual({
        handle: 'jane.test',
        locale: 'fr',
        token: expect.any(String),
      })
      const token = params.token

      // Make sure the 2FA field appears:
      await page.ensureTextVisibility('Confirmation 2FA', 'label')
      await page.ensureTextVisibility(
        'Consultez la boîte de réception de j***e@t***m pour y trouver un code de connexion, et saisissez-le ici.',
        'p',
      )

      assert(token, 'Ensure we generated a token')
      assert(
        token !== 'AAAAA-AAAAA',
        "Ensure generated token isn't our test token",
      )
      await page.typeInInput('emailOtp', 'AAAAA-AAAAA')

      await page.clickOnText('Confirmer')

      await page.ensureTextVisibility(
        'Les données que vous avez soumises sont invalides. Veuillez vérifier le formulaire et réessayer.',
        'p',
      )

      await page.typeInInput('emailOtp', token)

      await page.clickOnText('Confirmer')

      await page.assertTitle('Autoriser')
    })
  })

  describe('identifier input', () => {
    const isResetPasswordRequest = (url: URL) =>
      url.pathname.endsWith('/~api/reset-password-request')

    it('requires an email to reset the password of a local account', async ({
      network,
      context,
      appUrl,
    }) => {
      using sendResetPasswordMock = vi
        .spyOn(network.pds.ctx.mailer, 'sendResetPassword')
        .mockImplementation(async () => {
          // noop
        })

      await using page = await PageHelper.from(context, { languages })

      await page.goto(appUrl)

      await page.assertTitle('OAuth Client Example')

      const input = await page.typeInInput('identifier', 'alice.test')

      await page.navigationAction(async () => input.press('Enter'))

      await page.assertTitle('Connexion')

      await page.clickOnText('Oublié ?')

      await page.assertTitle('Mot de passe oublié')

      await page.typeInInput('identifier', 'alice.test')

      const { status, body } = await page.captureJsonResponse(
        isResetPasswordRequest,
        () => page.clickOnText('Suivant'),
      )

      expect(status).toBe(404)
      expect(body).toEqual({
        error: 'unknown_atproto_account_error',
        error_description: expect.any(String),
        identifier: 'alice.test',
      })

      await page.ensureTextVisibility('Une adresse email est requise.')

      await expect(
        page.ensureTextVisibility('Visitez', 'p', 500),
      ).rejects.toThrow('Waiting for selector')

      await page.assertTitle('Mot de passe oublié')

      expect(sendResetPasswordMock).toHaveBeenCalledTimes(0)
    })

    it('directs accounts hosted on another PDS to their service', async ({
      network,
      context,
      otherPds,
      remoteDid,
    }) => {
      // @NOTE Identified by DID: handles under ".test" are not resolvable
      // (neither through DNS nor through HTTPS well-known) from the provider's
      // handle resolver.

      using sendResetPasswordMock = vi
        .spyOn(network.pds.ctx.mailer, 'sendResetPassword')
        .mockImplementation(async () => {
          // noop
        })

      const otherIssuer = otherPds.ctx.cfg.oauth.issuer

      await using page = await PageHelper.from(context, { languages })

      await page.goto(new URL('/account/reset-password', network.pds.url))

      await page.assertTitle('Mot de passe oublié')

      await page.typeInInput('identifier', remoteDid)

      const { status, body } = await page.captureJsonResponse(
        isResetPasswordRequest,
        () => page.clickOnText('Suivant'),
      )

      expect(status).toBe(404)
      expect(body).toEqual({
        error: 'unknown_atproto_account_error',
        error_description: expect.any(String),
        identifier: remoteDid,
        issuer: otherIssuer,
      })

      await page.ensureTextVisibility(
        `Le compte "${remoteDid}" est hébergé ailleurs.`,
      )

      await page.ensureTextVisibility(
        `Visitez ${otherIssuer} pour gérer ce compte.`,
      )

      await page.ensureTextVisibility(
        otherIssuer,
        `p a[href=${JSON.stringify(otherIssuer)}]`,
      )

      expect(sendResetPasswordMock).toHaveBeenCalledTimes(0)
    })

    it('requires an email to reset the password of an unknown handle', async ({
      network,
      context,
    }) => {
      using sendResetPasswordMock = vi
        .spyOn(network.pds.ctx.mailer, 'sendResetPassword')
        .mockImplementation(async () => {
          // noop
        })

      await using page = await PageHelper.from(context, { languages })

      await page.goto(new URL('/account/reset-password', network.pds.url))

      await page.assertTitle('Mot de passe oublié')

      await page.typeInInput('identifier', 'nobody.test')

      const { status, body } = await page.captureJsonResponse(
        isResetPasswordRequest,
        () => page.clickOnText('Suivant'),
      )

      // Not a server_error: an identity that does not resolve is reported as
      // an unknown account, with no service to direct the user to.
      expect(status).toBe(404)
      expect(body).toEqual({
        error: 'unknown_atproto_account_error',
        error_description: expect.any(String),
        identifier: 'nobody.test',
      })

      await page.ensureTextVisibility('Une adresse email est requise.')

      await expect(
        page.ensureTextVisibility('Visitez', 'p', 500),
      ).rejects.toThrow('Waiting for selector')

      expect(sendResetPasswordMock).toHaveBeenCalledTimes(0)
    })

    it('rejects malformed identifiers through the browser', async ({
      network,
      context,
    }) => {
      await using page = await PageHelper.from(context, { languages })

      await page.goto(new URL('/account/sign-in', network.pds.url))

      await page.assertTitle('Connexion')

      await page.fillInput('identifier', 'a@@b')

      // @NOTE A `pattern` the browser fails to compile (e.g. an unescaped "-"
      // in a character class, under the "v" flag) is silently ignored, which
      // would make this false.
      await expect(page.getInputState('identifier')).resolves.toEqual({
        value: 'a@@b',
        valid: false,
        patternMismatch: true,
      })
    })
  })

  describe('access to every space', () => {
    it('must be acknowledged before authorizing', async ({
      browser,
      appUrl,
    }) => {
      const url = new URL(appUrl)
      url.searchParams.set('scope', 'space:*?authority=*')
      const spaceAppUrl = url.href

      await using page = await PageHelper.from(browser, { languages })

      await page.goto(spaceAppUrl)

      await page.assertTitle('OAuth Client Example')

      const input = await page.typeInInput('identifier', 'carol.test')

      await page.navigationAction(async () => input.press('Enter'))

      await page.assertTitle('Connexion')

      await page.typeInInput('password', 'carol-pass')

      await page.clickOnText('Se connecter')

      await page.assertTitle('Autoriser')

      await page.ensureTextVisibility(
        'Tous vos espaces et toutes vos données personnelles',
      )

      // Authorizing stays disabled until the access is acknowledged.
      await page.waitForVisible('button[type="submit"]:disabled')

      await page.clickOn('input[name="acknowledge"]')

      await page.navigationClick('Autoriser')

      await page.assertTitle('OAuth Client Example')

      await page.ensureTextVisibility('Token info', 'h2')

      await page.clickOnAriaLabel('User menu')

      await page.clickOnText('Sign out')

      await page.waitForNetworkIdle()
    })
  })

  describe("access to the user's own spaces", () => {
    it('warns without asking for acknowledgment', async ({
      context,
      appUrl,
    }) => {
      // @NOTE `self` rather than a space type: a space type without
      // collections must resolve to its declaration, which this network can't.
      const url = new URL(appUrl)
      url.searchParams.set('scope', 'space:*?authority=self')
      const spaceAppUrl = url.href

      await using page = await PageHelper.from(context, { languages })

      await page.goto(spaceAppUrl)

      await page.assertTitle('OAuth Client Example')

      const input = await page.typeInInput('identifier', 'carol.test')

      await page.navigationAction(async () => input.press('Enter'))

      await page.assertTitle('Connexion')

      await page.typeInInput('password', 'carol-pass')

      await page.clickOnText('Se connecter')

      await page.assertTitle('Autoriser')

      await page.ensureTextVisibility(
        'Les espaces peuvent contenir des données personnelles',
      )

      // A caution is shown, not acknowledged: the box only comes with a danger.
      await page.waitForHidden('input[name="acknowledge"]')

      await page.waitForVisible('button[type="submit"]:enabled')

      await page.navigationClick('Autoriser')

      await page.assertTitle('OAuth Client Example')

      await page.ensureTextVisibility('Token info', 'h2')

      await page.clickOnAriaLabel('User menu')

      await page.clickOnText('Sign out')

      await page.waitForNetworkIdle()
    })
  })
})
