import { randomBytes } from 'node:crypto'

export async function randomBuffer(bytesLength = 16) {
  return new Promise<Buffer>((resolve, reject) => {
    randomBytes(bytesLength, (err, buf) => {
      if (err) return reject(err)
      resolve(buf)
    })
  })
}

export async function randomHexId(bytesLength = 16) {
  const buffer = await randomBuffer(bytesLength)
  return buffer.toString('hex')
}
