import { decodeRouteParam } from "./routeParam"

describe("decodeRouteParam", () => {
    it("decodes spaces and special characters", () => {
        expect(decodeRouteParam("E2E%20Batch%201798652666274")).toBe("E2E Batch 1798652666274")
        expect(decodeRouteParam("a%2Fb%26c")).toBe("a/b&c")
    })

    it("leaves an already-plain value untouched", () => {
        expect(decodeRouteParam("0b6c1f2e-1111-4222-8333-944455556666")).toBe("0b6c1f2e-1111-4222-8333-944455556666")
    })

    it("does not throw on a malformed percent escape and returns the raw value", () => {
        expect(decodeRouteParam("100%")).toBe("100%")
        expect(decodeRouteParam("%E0%A4%A")).toBe("%E0%A4%A")
    })
})
