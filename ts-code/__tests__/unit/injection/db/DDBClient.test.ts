import { DDBClient, DEFAULT_DDB_CONFIG } from "../../../../src/injection/db/DDBClient"

async function resolvedRetry(client: DDBClient): Promise<{ maxAttempts: number, retryMode: string }> {
    // @ts-ignore - reach into the private document client to read the resolved SDK config
    const config: any = client["docClient"].config
    const strategy: any = await config.retryStrategy()
    return {
        maxAttempts: await config.maxAttempts(),
        retryMode: strategy.mode
    }
}

test('defaults to more attempts and adaptive retry so throttled calls back off instead of failing (GH-405)', async () => {
    expect(DEFAULT_DDB_CONFIG).toEqual({ maxAttempts: 6, retryMode: "adaptive" })

    const client: DDBClient = new DDBClient({ region: "us-west-2" })

    await expect(resolvedRetry(client)).resolves.toEqual({ maxAttempts: 6, retryMode: "adaptive" })
})

test('lets callers override the retry defaults', async () => {
    const client: DDBClient = new DDBClient({ region: "us-west-2", maxAttempts: 2, retryMode: "standard" })

    await expect(resolvedRetry(client)).resolves.toEqual({ maxAttempts: 2, retryMode: "standard" })
})
