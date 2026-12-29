import { decodePageToken, encodePageToken } from "../../../src/db/PageToken"

test('will round trip a composite key', () => {
    const key = { id: "abc", sortKey: 42, nested: { a: [1, 2] } }
    expect(decodePageToken(encodePageToken(key))).toEqual(key)
})

test('will encode as base64 of the JSON key', () => {
    expect(encodePageToken({ id: "x" })).toBe(Buffer.from('{"id":"x"}').toString("base64"))
    expect(encodePageToken({ id: "x" })).toBe("eyJpZCI6IngifQ==")
})

test('will decode a token produced elsewhere', () => {
    expect(decodePageToken("eyJpZCI6IngifQ==")).toEqual({ id: "x" })
})

test('will throw on valid base64 that is not JSON', () => {
    expect(() => decodePageToken(Buffer.from("not json").toString("base64"))).toThrow(SyntaxError)
})

test('will throw on an empty token', () => {
    expect(() => decodePageToken("")).toThrow(SyntaxError)
})
