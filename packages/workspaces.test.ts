import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const root = import.meta.dirname
const lock = JSON.parse(readFileSync(join(root, '../package-lock.json'), 'utf8'))
const workspaces = readdirSync(root).filter((dir) => existsSync(join(root, dir, 'package.json')))

it.each(workspaces)('includes the %s workspace and its npm link in the lockfile', (dir) => {
  const { name, version } = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'))
  const path = `packages/${dir}`
  expect(lock.packages[path]).toMatchObject({ name, version })
  expect(lock.packages[`node_modules/${name}`]).toMatchObject({ link: true, resolved: path })
})
