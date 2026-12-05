import type { SendMailOptions, Transporter } from 'nodemailer'
import { describe, expect, it, test, vi } from 'vitest'
import { ServerMailer } from './index.js'

// The `.hbs` templates are only compiled into `dist`, and the bodies don't
// matter here.
vi.mock('./templates.js', () => {
  const render = () => '<p>body</p>'
  return {
    resetPassword: render,
    deleteAccount: render,
    confirmEmail: render,
    updateEmail: render,
    signInAuthFactor: render,
    plcOperation: render,
  }
})

const token = 'ABCDE-12345'
const to = 'alice@test.com'

type SendMail = (opts: SendMailOptions) => Promise<unknown>

function createMailer(sendMail: SendMail, name?: string) {
  const transporter = { use: () => {}, sendMail } as unknown as Transporter
  return new ServerMailer(
    transporter,
    {
      smtpUrl: 'smtp://localhost',
      fromAddress: 'noreply@test.com',
      disableConfirmationLink: false,
    },
    { name },
    'https://pds.test',
  )
}

describe(ServerMailer, () => {
  // Mail clients such as Gmail look for the code in a plain
  // "Your X code is Y" subject to offer a "Copy code" button.
  test.each([
    {
      note: 'sendSignInAuthFactor',
      send: (m: ServerMailer) =>
        m.sendSignInAuthFactor({ token, handle: null }, { to }),
      subject: `Your Bluesky sign-in code is ${token}`,
    },
    {
      note: 'sendConfirmEmail',
      send: (m: ServerMailer) => m.sendConfirmEmail({ token }, { to }),
      subject: `Your Bluesky email confirmation code is ${token}`,
    },
    {
      note: 'sendUpdateEmail',
      send: (m: ServerMailer) => m.sendUpdateEmail({ token }, { to }),
      subject: `Your Bluesky email update code is ${token}`,
    },
    {
      note: 'sendResetPassword',
      send: (m: ServerMailer) =>
        m.sendResetPassword({ token, handle: 'alice.test' }, { to }),
      subject: `Your Bluesky password reset code is ${token}`,
    },
    {
      note: 'sendAccountDelete',
      send: (m: ServerMailer) => m.sendAccountDelete({ token }, { to }),
      subject: `Your Bluesky account deletion code is ${token}`,
    },
    {
      note: 'sendPlcOperation',
      send: (m: ServerMailer) => m.sendPlcOperation({ token }, { to }),
      subject: `Your Bluesky PLC update code is ${token}`,
    },
  ])('$note', async ({ send, subject }) => {
    using sendMail = vi.fn<SendMail>(async () => ({}))
    await send(createMailer(sendMail))
    expect(sendMail).toHaveBeenCalledOnce()
    expect(sendMail.mock.calls[0][0].subject).toBe(subject)
  })

  it('uses the branded service name in the subject', async () => {
    using sendMail = vi.fn<SendMail>(async () => ({}))
    await createMailer(sendMail, 'Example PDS').sendSignInAuthFactor(
      { token, handle: null },
      { to },
    )
    expect(sendMail.mock.calls[0][0].subject).toBe(
      `Your Example PDS sign-in code is ${token}`,
    )
  })

  it('lets callers override the subject', async () => {
    using sendMail = vi.fn<SendMail>(async () => ({}))
    await createMailer(sendMail).sendConfirmEmail(
      { token },
      { to, subject: 'Custom' },
    )
    expect(sendMail.mock.calls[0][0].subject).toBe('Custom')
  })
})
