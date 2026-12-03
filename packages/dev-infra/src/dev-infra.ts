import { execFile, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const COMPOSE_FILE = fileURLToPath(
  new URL('../docker-compose.yaml', import.meta.url),
)

/** The single-use services of docker-compose.yaml. */
const SERVICES = ['db_test', 'redis_test']

/** How the command or the tests reach the {@link SERVICES}. */
const DOCKER_ENV = {
  // for psql
  PGHOST: 'localhost',
  PGPORT: '5433',
  PGUSER: 'pg',
  PGPASSWORD: 'password',
  PGDATABASE: 'postgres',
  DB_POSTGRES_URL: 'postgresql://pg:password@127.0.0.1:5433/postgres',
  REDIS_HOST: '127.0.0.1:6380',
}

/**
 * Set, to the owner's pid, in the environment of whatever runs with a
 * dev-infra: a nested {@link startDevInfra} (e.g. the global setup of
 * `with-dev-infra vitest run`) leaves setup and cleanup to the outer one.
 */
const OWNER_ENV = 'DEV_INFRA_OWNER_PID'

/**
 * Set, in the same environment, to the prefix of the databases that test
 * workers create for themselves (see vitest-setup.ts). The owner drops them.
 */
export const DB_PREFIX_ENV = 'DEV_INFRA_DB_PREFIX'

const DROP_SCHEMAS = `DO $$
DECLARE s name;
BEGIN
  FOR s IN
    SELECT schema_name FROM information_schema.schemata
    WHERE schema_name NOT LIKE 'pg\\_%' AND schema_name <> 'information_schema'
  LOOP
    EXECUTE format('DROP SCHEMA %I CASCADE', s);
  END LOOP;
END $$`

export interface DevInfra extends Disposable {
  /** The environment variables to run the command, or the tests, with. */
  readonly env: Readonly<Record<string, string>>
}

/**
 * Provides an ephemeral postgres and redis: the `db_test` and `redis_test`
 * docker compose services or, with `DEV_INFRA=native` or when docker is
 * unavailable, the postgres at `DB_TEST_POSTGRES_URL` and the redis at
 * `REDIS_TEST_HOST` (optional).
 *
 * Disposing it, or exiting the process, removes the containers it started
 * (containers that were already running are left to whoever started them), or
 * drops every schema of that postgres database and flushes that redis. Either
 * way, the databases of the test workers are dropped.
 *
 * With `DEV_INFRA=off`, it provides nothing and the environment is used as is.
 */
export async function startDevInfra(): Promise<DevInfra> {
  if (process.env.DEV_INFRA === 'off' || process.env[OWNER_ENV]) {
    return { env: {}, [Symbol.dispose]() {} }
  }

  // Cleanup is synchronous so that it can run on exit too: a signal can end
  // the process without disposing (vitest exits on SIGINT without running its
  // global teardowns).
  const stack = new DisposableStack()
  const onExit = () => stack.dispose()
  process.once('exit', onExit)
  stack.defer(() => process.off('exit', onExit))

  try {
    const dbPrefix = `devinfra_${process.pid}`
    const env =
      process.env.DEV_INFRA === 'native' || !(await isDockerAvailable())
        ? await startNative(stack, dbPrefix)
        : await startDocker(stack, dbPrefix)
    return {
      env: {
        ...env,
        [OWNER_ENV]: String(process.pid),
        [DB_PREFIX_ENV]: dbPrefix,
      },
      [Symbol.dispose]: () => stack.dispose(),
    }
  } catch (err) {
    stack.dispose()
    throw err
  }
}

async function startDocker(stack: DisposableStack, dbPrefix: string) {
  const running = await runningServices()
  if (SERVICES.every((service) => running.has(service))) {
    log(
      `${SERVICES.join(' and ')} already running, leaving them to their owner`,
    )
    stack.defer(() =>
      dropDatabases(
        'docker',
        composeArgs('exec', '--no-TTY', 'db_test', 'psql', '--username=pg'),
        dbPrefix,
      ),
    )
  } else {
    // registered first, to remove them even if starting them fails halfway
    stack.defer(() =>
      composeSync('rm', '--force', '--stop', '--volumes', ...SERVICES),
    )
    await compose('up', '--detach', '--wait', '--force-recreate', ...SERVICES)
  }
  return DOCKER_ENV
}

async function startNative(stack: DisposableStack, dbPrefix: string) {
  // Every schema of this database gets dropped, so it is never taken from
  // DB_POSTGRES_URL, which may point at a database worth keeping.
  const postgresUrl = process.env.DB_TEST_POSTGRES_URL
  if (!postgresUrl) {
    throw new Error(
      'DB_TEST_POSTGRES_URL is not set (and DEV_INFRA=native or docker is unavailable): point it at a throwaway postgres database.',
    )
  }
  const redisHost = process.env.REDIS_TEST_HOST
  log(
    redisHost
      ? 'using DB_TEST_POSTGRES_URL and REDIS_TEST_HOST'
      : 'using DB_TEST_POSTGRES_URL (REDIS_TEST_HOST is not set, continuing without redis)',
  )

  stack.defer(() => runSync('psql', psqlArgs(postgresUrl, DROP_SCHEMAS)))
  stack.defer(() => dropDatabases('psql', [postgresUrl], dbPrefix))
  if (redisHost) {
    stack.defer(() =>
      runSync('redis-cli', ['-u', `redis://${redisHost}`, 'flushall']),
    )
  }
  await run('psql', psqlArgs(postgresUrl, 'CREATE SCHEMA IF NOT EXISTS public'))

  return { DB_POSTGRES_URL: postgresUrl, REDIS_HOST: redisHost ?? '' }
}

async function isDockerAvailable(): Promise<boolean> {
  try {
    await execFileAsync('docker', ['ps', '--quiet'])
    return true
  } catch {
    return false
  }
}

async function runningServices(): Promise<Set<string>> {
  const { stdout } = await execFileAsync('docker', [
    ...composeArgs('ps', '--format', 'json', '--status', 'running'),
  ])
  // Depending on its version, compose prints one JSON array or one JSON
  // object per line (docker/compose#10958).
  const containers: { Service: string }[] = stdout.trimStart().startsWith('[')
    ? JSON.parse(stdout)
    : stdout
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
  return new Set(containers.map((container) => container.Service))
}

function composeArgs(...args: string[]) {
  return ['compose', '--file', COMPOSE_FILE, ...args]
}

function compose(...args: string[]) {
  return run('docker', composeArgs(...args), `docker compose ${args[0]}`)
}

function composeSync(...args: string[]) {
  runSync('docker', composeArgs(...args), `docker compose ${args[0]}`)
}

function psqlArgs(url: string, sql: string) {
  return [
    url,
    '--quiet',
    '--no-psqlrc',
    '--set=ON_ERROR_STOP=1',
    '--command=SET client_min_messages = warning',
    `--command=${sql}`,
  ]
}

/** Runs a command with its output on stderr, rejecting if it fails. */
async function run(command: string, args: string[], name = command) {
  const child = spawn(command, args, { stdio: ['ignore', 2, 2] })
  const [code, signal] = await once(child, 'exit')
  if (code !== 0) {
    throw new Error(`${name} failed (${signal ?? `exit code ${code}`})`)
  }
}

/** Drops the databases of the test workers, with `psql` run as `command`. */
function dropDatabases(command: string, args: string[], dbPrefix: string) {
  // DROP DATABASE can't run in a transaction, so not in a DO block either.
  const sql = `SELECT format('DROP DATABASE %I WITH (FORCE)', datname)
    FROM pg_database WHERE starts_with(datname, '${dbPrefix}_') \\gexec`
  runSync(
    command,
    [...args, '--quiet', '--no-psqlrc', '--set=ON_ERROR_STOP=1'],
    'dropping the test databases',
    sql,
  )
}

/** Runs a command synchronously with its output on stderr, logging if it fails. */
function runSync(
  command: string,
  args: string[],
  name = command,
  input?: string,
) {
  const { status, signal, error } = spawnSync(command, args, {
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 2, 2],
  })
  if (error || status !== 0) {
    log(`${name} failed (${error?.message ?? signal ?? `exit code ${status}`})`)
  }
}

function log(message: string) {
  console.error(`[dev-infra] ${message}`)
}
