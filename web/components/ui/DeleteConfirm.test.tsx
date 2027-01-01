import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import type { ActionState } from "@/lib/actionState"

const mockRefresh = jest.fn()

jest.mock("next/navigation", () => ({
    useRouter: () => ({ refresh: mockRefresh }),
}))

import { DeleteConfirm } from "./DeleteConfirm"

afterEach(() => {
    jest.clearAllMocks()
})

test("renders the message, Cancel and Confirm delete buttons and every hidden field", () => {
    const action = jest.fn(async (): Promise<ActionState> => ({ success: false }))
    const { container } = render(
        <DeleteConfirm action={action} onCancel={jest.fn()} fields={{ id: "abc", extra: "x" }} message="Really?" />
    )

    expect(screen.getByText("Really?")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Confirm delete" })).toBeTruthy()
    const hidden = Array.from(container.querySelectorAll('input[type="hidden"]')).map((el) => [
        (el as HTMLInputElement).name,
        (el as HTMLInputElement).value,
    ])
    expect(hidden).toEqual([
        ["id", "abc"],
        ["extra", "x"],
    ])
})

test("applies the given class names to the form, message and button row", () => {
    const { container } = render(
        <DeleteConfirm
            action={jest.fn(async (): Promise<ActionState> => ({ success: false }))}
            onCancel={jest.fn()}
            fields={{}}
            message="Sure?"
            styles={{ form: "f", warning: "w", actions: "a" }}
        />
    )

    expect(container.querySelector("form")?.className).toBe("f")
    expect(screen.getByText("Sure?").className).toBe("w")
    expect(container.querySelector(".a")).not.toBeNull()
})

test("Cancel calls onCancel without submitting", () => {
    const action = jest.fn(async (): Promise<ActionState> => ({ success: false }))
    const onCancel = jest.fn()
    render(<DeleteConfirm action={action} onCancel={onCancel} fields={{ id: "abc" }} message="m" />)

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
})

test("Confirm delete submits the hidden fields to the action", async () => {
    const action = jest.fn(async (_prev: ActionState, formData: FormData): Promise<ActionState> => { void formData; return { success: false } })
    render(<DeleteConfirm action={action} onCancel={jest.fn()} fields={{ id: "abc" }} message="m" />)

    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }))

    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    expect(action.mock.calls[0][1].get("id")).toBe("abc")
})

test("shows the action's error in an alert and does not call onSuccess", async () => {
    const action = jest.fn(async (): Promise<ActionState> => ({ success: false, error: "Nope" }))
    const onSuccess = jest.fn()
    render(<DeleteConfirm action={action} onCancel={jest.fn()} fields={{}} message="m" onSuccess={onSuccess} />)

    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }))

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Nope"))
    expect(onSuccess).not.toHaveBeenCalled()
})

test("calls onSuccess and refreshes the router when the action succeeds", async () => {
    const action = jest.fn(async (): Promise<ActionState> => ({ success: true }))
    const onSuccess = jest.fn()
    render(<DeleteConfirm action={action} onCancel={jest.fn()} fields={{}} message="m" onSuccess={onSuccess} />)

    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    expect(mockRefresh).toHaveBeenCalled()
})
