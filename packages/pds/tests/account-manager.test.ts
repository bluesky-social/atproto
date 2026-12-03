import { launch } from 'puppeteer'
import { describe, expect, vi } from 'vitest'
import { noAppViewTest } from '@atproto/dev-infra/fixtures'
import { PageHelper } from './_puppeteer.js'

const it = noAppViewTest
  // eslint-disable-next-line no-empty-pattern -- Vitest requires destructured fixture dependencies.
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
  // The tests use alice's account through the browser, rather than through
  // `sc`, hence `auto`.
  .extend('accounts', { scope: 'file', auto: true }, async ({ network }) => {
    const sc = network.getSeedClient()

    await sc.createAccount('alice', {
      email: 'alice@test.com',
      handle: 'alice.test',
      password: 'alice-pass',
    })
  })

describe('account manager', () => {
  // @NOTE We are using another language than "en" as default language to
  // test the language negotiation.
  const languages = ['fr-BE', 'fr', 'en-US', 'en']

  it.afterEach(({ network }) => network.processAll())

  it('allows creating an account', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle(`Se connecter`)

    await page.clickOnText('Créer un nouveau compte')

    await page.typeInInput('handle', 'bob')

    await page.clickOnText('Suivant')

    await page.typeInInput('email', 'bob@test.com')
    await page.typeInInput('password', 'bob-pass')

    await page.clickOnText('Inscription')

    await page.waitForNetworkIdle()

    await page.ensureTextVisibility('bob.test', 'span')
    // The sentence carries a line break after "Atmosphère"; match its tail
    await page.ensureTextVisibility('est hébergé chez')

    await page.assertTitle('Mon compte Atmosphère')
  })

  it('allows switching accounts', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnAriaLabel(`Sélecteur de compte`)
    await page.clickOnText('Sélectionner un autre compte')
    await page.clickOnText('Un autre compte', '*')

    await page.typeInInput('identifier', 'alice.test')
    const input = await page.typeInInput('password', 'alice-pass')

    input.press('Enter')

    await page.ensureTextVisibility('alice.test', 'span')

    await page.clickOnAriaLabel(`Sélecteur de compte`)
    await page.clickOnText('Sélectionner un autre compte')

    await page.ensureTextVisibility('alice.test', 'span')
    await page.ensureTextVisibility('bob.test', 'span')
  })

  it('forgot about the ephemeral session when loading the page again', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.ensureTextVisibility('bob.test', 'span')

    await expect(async () => {
      await page.ensureTextVisibility('alice.test', 'span', 500)
    }).rejects.toThrow('Waiting for selector')
  })

  it('allows changing the password', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText('Mot de passe')

    using sendResetPasswordMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendResetPassword')
      .mockImplementation(async () => {
        // noop
      })

    await page.clickOnText('Envoyer le code de vérification')

    await page.waitForNetworkIdle()

    expect(sendResetPasswordMock).toHaveBeenCalledTimes(1)

    const [params] = sendResetPasswordMock.mock.lastCall!
    expect(params).toEqual({
      handle: 'bob.test',
      locale: 'fr',
      token: expect.any(String),
    })

    await page.typeInInput('token', params.token)
    await page.typeInInput('password', 'bob-new-pass')

    await page.clickOnText('Valider')

    await page.ensureNotification('Réinitialisation du mot de passe réussie')
  })

  it('shows email 2FA as disabled until the email is verified', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    // The 2FA row's label lives inside a disabled <button> until the email is
    // verified. Matching the label span and constraining its ancestor proves
    // the row is present *and* disabled.
    await page.ensureTextVisibility(
      'Auth. à deux facteurs (2FA)',
      'button[disabled] span',
    )
  })

  it('allows verifying the email address', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.ensureTextVisibility('E-mail non vérifié', 'span')

    await page.clickOnText('Vérifier')

    using sendConfirmEmailMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendConfirmEmail')
      .mockImplementation(async () => {
        // noop
      })

    await page.clickOnText('Envoyer le code de vérification', 'button')

    await page.waitForNetworkIdle()

    expect(sendConfirmEmailMock).toHaveBeenCalledTimes(1)

    const [params] = sendConfirmEmailMock.mock.lastCall!
    expect(params).toEqual({
      locale: 'fr',
      token: expect.any(String),
    })

    await page.typeInInput('token', params.token)
    await page.clickOnText('Valider')

    await page.ensureNotification('Adresse email vérifiée')
  })

  it('allows enabling and disabling email based 2FA', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })
    await page.goto(new URL('/account', network.pds.url))

    using sendUpdateEmailMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendUpdateEmail')
      .mockImplementation(async () => {
        // noop
      })

    await page.clickOnText('Compte utilisateur', 'a')

    await page.ensureTextVisibility('Auth. à deux facteurs (2FA)', 'span')

    await page.clickOnText('Auth. à deux facteurs (2FA)')

    await page.ensureTextVisibility(
      "Activer l'authentification à deux facteurs",
      'h2',
    )

    // We need to explicitly click on the enable button in the dialog,
    // otherwise we end up clicking on the "enable" behind the dialog.
    await page.clickOnText('Activer', 'div[role=dialog] button')

    await page.waitForNetworkIdle()

    // @NOTE The row reports the current state, not the next action, so it
    // reads "Activée" once 2FA is on.
    await page.ensureTextVisibility('Activée', 'span')

    expect(sendUpdateEmailMock).toHaveBeenCalledTimes(0)

    // Disabling 2FA:
    await page.clickOnText('Auth. à deux facteurs (2FA)')
    await page.ensureTextVisibility(
      "Désactiver l'authentification à deux facteurs",
      'h2',
    )

    await page.clickOnText('Envoyer un email de vérification', 'button')
    await page.waitForNetworkIdle()

    expect(sendUpdateEmailMock).toHaveBeenCalledTimes(1)
    const [params] = sendUpdateEmailMock.mock.lastCall!
    expect(params).toEqual({
      locale: 'fr',
      token: expect.any(String),
    })

    await page.ensureTextVisibility('Code de vérification', 'label')
    await page.typeInInput('token', params.token)

    // We need to explicitly click on the disable button in the dialog,
    // otherwise we end up clicking on the "disable" behind the dialog.
    await page.clickOnText('Désactiver', 'div[role=dialog] button')

    await page.waitForNetworkIdle()

    await page.ensureTextVisibility('Désactivée', 'span')
  })

  it('allows changing the username', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText("Nom d'utilisateur")

    await page.clickOnText("Utiliser un nom d'utilisateur par défaut")

    await page.typeInInput('handle', 'bob-renamed')

    await page.clickOnText('Valider')

    await page.waitForNetworkIdle()

    await page.ensureTextVisibility('bob-renamed.test', 'span')
  })

  it('allows changing the email address', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText('Adresse email')

    // `context.ts` opts into this warning because updating an email writes it
    // to the confirmed-email column, so leaving 2FA on can lock the account
    // out. Asserting it renders keeps the copy and the behaviour it describes
    // (`helpers/account.ts` clearing `emailAuthFactorAt`) from drifting apart.
    // TODO: Remove this assertion when unconfirmed emails are stored
    // separately — updating an email will no longer disable 2FA.
    await page.ensureTextVisibility(
      'Si vous mettez à jour votre adresse email, la 2FA par email (si activée) sera désactivée.',
      'p',
    )

    using sendUpdateEmailMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendUpdateEmail')
      .mockImplementation(async () => {
        // noop
      })

    const emailInput = await page.typeInInput(
      'email',
      'bob-new-email@example.com',
    )
    emailInput.press('Enter')

    await page.waitForNetworkIdle()

    expect(sendUpdateEmailMock).toHaveBeenCalledTimes(1)

    const [updateParams] = sendUpdateEmailMock.mock.lastCall!
    expect(updateParams).toEqual({
      locale: 'fr',
      token: expect.any(String),
    })

    const codeInput = await page.typeInInput('token', updateParams.token)
    codeInput.press('Enter')

    await page.ensureNotification("Modification de l'adresse email réussie")

    // The email needs to be verified again
    await page.ensureTextVisibility('E-mail non vérifié', 'span')
  })

  it('allows signing out & signing back in', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnAriaLabel(`Sélecteur de compte`)
    await page.clickOnText('Se déconnecter')

    await page.assertTitle(`Se connecter`)
    await page.clickOnText('Se connecter')

    await page.clickOnText('Se souvenir de ce compte sur cet appareil', 'label')
    await page.typeInInput('identifier', 'bob-new-email@example.com')
    const input = await page.typeInInput('password', 'bob-new-pass')

    input.press('Enter')

    await page.ensureTextVisibility('bob-renamed.test', 'span')
  })

  it('does not ask for a token when changing a non-verified email', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText('Adresse email')

    using sendUpdateEmailMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendUpdateEmail')
      .mockImplementation(async () => {
        // noop
      })

    const emailInput = await page.typeInInput(
      'email',
      'bob-new-email@example.com',
    )
    emailInput.press('Enter')

    await page.waitForNetworkIdle()

    expect(sendUpdateEmailMock).not.toHaveBeenCalled()

    await page.clickOnText('Plus tard')

    await page.ensureNotification("Modification de l'adresse email réussie")

    // The email needs to be verified again
    await page.ensureTextVisibility('E-mail non vérifié', 'span')
  })

  it('rejects racial slurs when changing username', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText("Nom d'utilisateur")

    await page.clickOnText("Utiliser un nom d'utilisateur par défaut")

    // Try to change username to a racial slur
    await page.typeInInput('handle', 'nigger')

    await page.clickOnText('Valider')

    await page.waitForNetworkIdle()

    // Should display appropriate error message
    await page.ensureTextVisibility(
      "Le nom d'utilisateur contient un langage inapproprié",
    )

    // Username should not have changed
    await page.clickOnText('Retour')
    await page.ensureTextVisibility('bob-renamed.test', 'span')
  })

  it('rejects custom domain when not configured', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText("Nom d'utilisateur")

    await page.clickOnText('Utiliser un nom de domaine que je possède')

    // DNS is the default verification method
    await page.ensureTextVisibility(
      'Ajoutez le champ suivant à la configuration DNS de votre domaine.',
    )
    await page.ensureTextVisibility('_atproto.<votre-domaine>', 'code')
    await page.ensureTextVisibility('TXT', 'code')

    // Switch to HTTP verification method
    await page.clickOnText('HTTP', 'span')

    await page.ensureTextVisibility(
      "Rendez un fichier texte avec le contenu ci-dessous disponible à l'URL suivante.",
    )
    await page.ensureTextVisibility(
      'https://<votre-domaine>/.well-known/atproto-did',
      'code',
    )

    // Try to use an unconfigured domain
    await page.typeInInput('domain', 'notconfigured.com')

    await page.clickOnText('Vérifier et enregistrer')

    await page.waitForNetworkIdle()

    // Should display appropriate error message
    await page.ensureTextVisibility(
      "Le nom d'utilisateur n'a pas pu être résolu",
    )

    // Username should not have changed
    await page.clickOnText('Retour')
    await page.ensureTextVisibility('bob-renamed.test', 'span')
  })

  it('allows deactivating & reactivating the account', async ({
    browser,
    network,
  }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText('Désactiver le compte')

    await page.ensureTextVisibility(
      'limite de temps pour la désactivation du compte',
    )

    await page.clickOnText('Oui, désactiver')

    await page.waitForNetworkIdle()

    // The row should now offer re-activation
    await page.ensureTextVisibility('Réactiver le compte', 'span')

    // @NOTE Deactivation raises a success toast. Its viewport is fixed to the
    // bottom of the screen and each toast captures pointer events, so it
    // overlays the settings rows beneath it — clicking "Réactiver le compte"
    // through it lands on the toast, not the row. Dismiss it (and wait for its
    // exit animation to finish) before interacting with the row.
    await page.clickOn('[data-slot="toast-close"]')
    await page.waitForHidden('[data-slot="toast"]')

    await page.clickOnText('Réactiver le compte')

    // @NOTE The dialog's submit label ("Réactiver") is a substring of the
    // trigger row ("Réactiver le compte"), which comes first in DOM order, so
    // we target the dialog's submit button instead of using its text.
    await page.clickOn('[role="dialog"] button[type="submit"]')

    await page.waitForNetworkIdle()

    await page.ensureTextVisibility('Désactiver le compte', 'span')
  })

  it('allows deleting the account', async ({ browser, network }) => {
    await using page = await PageHelper.from(browser, { languages })

    await page.goto(new URL('/account', network.pds.url))

    await page.assertTitle('Mon compte Atmosphère')

    await page.clickOnText('Compte utilisateur', 'a')

    await page.clickOnText('Supprimer le compte')

    using sendAccountDeleteMock = vi
      .spyOn(network.pds.ctx.mailer, 'sendAccountDelete')
      .mockImplementation(async () => {
        // noop
      })

    await page.clickOnText("Envoyer l'email")

    await page.waitForNetworkIdle()

    expect(sendAccountDeleteMock).toHaveBeenCalledTimes(1)

    const [params] = sendAccountDeleteMock.mock.lastCall!
    expect(params).toEqual({
      locale: 'fr',
      token: expect.any(String),
    })

    await page.typeInInput('token', params.token)
    await page.typeInInput('password', 'bob-new-pass')

    await page.clickOnText('Supprimer mon compte')

    // A final confirmation step is displayed
    await page.ensureTextVisibility('Êtes-vous vraiment, vraiment sûr ?', 'h2')

    await page.clickOnText('Oui, supprimer mon compte')

    // Once the account is deleted, the session is gone and the user is
    // brought back to the sign-in page.
    await page.assertTitle('Se connecter')
  })
})
