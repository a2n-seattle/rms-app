// eslint-disable-next-line @typescript-eslint/no-require-imports
const { runJest } = require('../../../../backend-jest-runner')

type Callback = (error: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => void

// Fake `exec` that immediately invokes the callback with the given result.
function fakeExec(error: (Error & { code?: unknown }) | null, stdout = '', stderr = '') {
    return (_command: string, _options: unknown, callback: Callback) => callback(error, stdout, stderr)
}

describe('runJest', () => {
    let logSpy: jest.SpyInstance
    let errorSpy: jest.SpyInstance
    beforeEach(() => {
        logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined)
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    })
    afterEach(() => jest.restoreAllMocks())

    test('leaves the exit code alone when jest passes', () => {
        const proc: { exitCode?: number } = {}
        runJest('jest', {}, fakeExec(null, 'all good'), proc)
        expect(proc.exitCode).toBeUndefined()
        expect(logSpy).toHaveBeenCalledWith('stdout: all good')
    })

    test('passes the command and options through to exec', () => {
        const exec = jest.fn()
        runJest('jest --foo', { cwd: '/x' }, exec, {})
        expect(exec).toHaveBeenCalledWith('jest --foo', { cwd: '/x' }, expect.any(Function))
    })

    test("propagates jest's non-zero exit code (the GH-403 bug: it used to exit 0)", () => {
        const proc: { exitCode?: number } = {}
        runJest('jest', {}, fakeExec(Object.assign(new Error('failed'), { code: 2 }), '', 'boom'), proc)
        expect(proc.exitCode).toBe(2)
        expect(errorSpy).toHaveBeenCalledWith('stderr: boom')
    })

    test('falls back to exit code 1 when exec gives no numeric code', () => {
        const proc: { exitCode?: number } = {}
        runJest('jest', {}, fakeExec(Object.assign(new Error('killed'), { code: 'ENOENT' })), proc)
        expect(proc.exitCode).toBe(1)
    })
})
