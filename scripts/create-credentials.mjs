import { randomBytes, scryptSync } from 'node:crypto'
import readline from 'node:readline'

if (!process.stdin.isTTY) {
  console.error('Execute em um terminal interativo.')
  process.exit(1)
}

readline.emitKeypressEvents(process.stdin)
process.stdin.setRawMode(true)
process.stdout.write('Senha do ChatWeb (não será exibida): ')
let password = ''
process.stdin.on('keypress', (character, key) => {
  if (key.ctrl && key.name === 'c') process.exit(130)
  if (key.name === 'backspace') password = password.slice(0, -1)
  else if (key.name === 'return') {
    process.stdin.setRawMode(false)
    process.stdout.write('\n')
    if (password.length < 16) {
      console.error('Use pelo menos 16 caracteres.')
      process.exit(1)
    }
    const salt = randomBytes(16)
    const hash = scryptSync(password, salt, 64)
    password = ''
    process.stdout.write(`CHATWEB_PASSWORD_HASH=${salt.toString('hex')}:${hash.toString('hex')}\n`)
    process.stdout.write(`CHATWEB_SESSION_SECRET=${randomBytes(32).toString('hex')}\n`)
    process.exit(0)
  } else if (character && !key.ctrl) password += character
})
