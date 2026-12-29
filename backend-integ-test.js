/**
 * Test Backend Code
 */
const { runJest } = require("./backend-jest-runner")

const MASTER_PATH = __dirname

// Compile Typescript
runJest("jest --runInBand --coverage=false --colors --testPathPattern='.*/integration/.*.test.js'",
    {
        cwd: MASTER_PATH
    }
)
