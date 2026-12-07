/**
 * Shared runner for the backend-*-test.js scripts.
 *
 * Runs a jest command, relays its output, and -- the point of this file --
 * makes the process exit non-zero when jest fails. The scripts used to log
 * "exec error" and return, so `npm run test:integ` exited 0 with every test
 * failing and backend-cd.yml (and the dev-loop's post-merge-check) could never
 * see a failure (GH-403).
 */
const { exec } = require("child_process")

function runJest(command, options, execFn = exec, proc = process) {
    return execFn(command, options, (error, stdout, stderr) => {
        if (stderr) {
            console.error(`stderr: ${stderr}`)
        }
        if (stdout) {
            console.log(`stdout: ${stdout}`)
        }
        if (error) {
            console.error(`exec error: ${error}`)
            proc.exitCode = typeof error.code === "number" && error.code > 0 ? error.code : 1
        }
    })
}

module.exports = { runJest }
