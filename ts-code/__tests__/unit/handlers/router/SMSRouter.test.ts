const mockSendMessages = jest.fn()
const mockProcessRequest = jest.fn()

jest.mock("@aws-sdk/client-pinpoint", () => ({
    Pinpoint: jest.fn().mockImplementation(() => ({ sendMessages: mockSendMessages }))
}))
jest.mock("../../../../src/handlers/router/Router", () => ({
    Router: jest.fn().mockImplementation(() => ({ processRequest: mockProcessRequest }))
}))
jest.mock("../../../../src/injection/db/DDBClient", () => ({ DDBClient: jest.fn() }))
jest.mock("../../../../src/injection/metrics/CloudWatchClient", () => ({ CloudWatchClient: jest.fn() }))

import { handler } from "../../../../src/handlers/router/SMSRouter"
import { Router } from "../../../../src/handlers/router/Router"

function record(message: string): any {
    return { Sns: { Message: message } }
}

function sms(body: string, from: string, to: string): string {
    return JSON.stringify({ messageBody: body, originationNumber: from, destinationNumber: to })
}

function run(...messages: string[]): Promise<void> {
    return (handler as any)({ Records: messages.map(record) }, {}, (): void => undefined)
}

beforeEach(() => {
    mockSendMessages.mockReset().mockResolvedValue({})
    mockProcessRequest.mockReset()
    ;(Router as unknown as jest.Mock).mockClear()
    process.env.PinpointAppId = "app-123"
    jest.spyOn(console, "log").mockImplementation(() => undefined)
    jest.spyOn(console, "error").mockImplementation(() => undefined)
})

afterEach(() => {
    jest.restoreAllMocks()
})

test('will route the body from the sender and reply with swapped numbers', async () => {
    mockProcessRequest.mockResolvedValue("Borrowed camera")

    await run(sms("borrow camera", "+15550001111", "+15559998888"))

    expect(mockProcessRequest).toHaveBeenCalledWith("borrow camera", "+15550001111")
    expect(mockSendMessages).toHaveBeenCalledTimes(1)
    expect(mockSendMessages).toHaveBeenCalledWith({
        ApplicationId: "app-123",
        MessageRequest: {
            Addresses: { "+15550001111": { ChannelType: "SMS" } },
            MessageConfiguration: {
                SMSMessage: {
                    Body: "Borrowed camera",
                    MessageType: "PROMOTIONAL",
                    OriginationNumber: "+15559998888"
                }
            }
        }
    })
})

test('will send the stringified reason when the router rejects', async () => {
    mockProcessRequest.mockRejectedValue(new Error("Unknown item"))

    await run(sms("borrow ghost", "+15550001111", "+15559998888"))

    expect(mockSendMessages.mock.calls[0][0].MessageRequest.MessageConfiguration.SMSMessage.Body).toBe("Error: Unknown item")
})

test('will log and swallow a Pinpoint failure', async () => {
    mockProcessRequest.mockResolvedValue("ok")
    const failure = new Error("pinpoint down")
    mockSendMessages.mockRejectedValue(failure)

    await expect(run(sms("hi", "+15550001111", "+15559998888"))).resolves.toBeUndefined()

    expect(console.error).toHaveBeenCalledWith("Error encountered when attempting to send to +15550001111:")
    expect(console.error).toHaveBeenCalledWith(failure)
})

test('will process every record with its own numbers', async () => {
    mockProcessRequest.mockImplementation((body: string): Promise<string> => Promise.resolve(`reply ${body}`))

    await run(sms("a", "+1111", "+9999"), sms("b", "+2222", "+9999"))

    expect(Router).toHaveBeenCalledTimes(2)
    const sent = mockSendMessages.mock.calls.map((c: any[]) => [
        Object.keys(c[0].MessageRequest.Addresses)[0],
        c[0].MessageRequest.MessageConfiguration.SMSMessage.Body
    ])
    expect(sent).toEqual([["+1111", "reply a"], ["+2222", "reply b"]])
})

test('will reject on a record whose message is not JSON', async () => {
    await expect(run("not json")).rejects.toThrow(SyntaxError)
    expect(mockSendMessages).not.toHaveBeenCalled()
})
