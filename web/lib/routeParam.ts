/**
 * Decodes a dynamic route segment. Next hands `params` over still percent-encoded for names
 * with a space or other special character (GH-462: `E2E%20Batch%20123` reached the API as is
 * and the batch page threw "Unable to find Batch"). A malformed escape such as a lone `%`
 * makes decodeURIComponent throw a URIError, so fall back to the raw value instead.
 */
export function decodeRouteParam(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}
