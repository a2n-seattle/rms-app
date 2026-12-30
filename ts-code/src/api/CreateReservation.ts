import { ScheduleTable } from "../db/ScheduleTable"
import { UserTable } from "../db/UserTable"
import { TransactionsTable } from "../db/TransactionsTable"
import { ScheduleSchema } from "../db/Schemas"
import { DBClient } from "../injection/db/DBClient"
import { MetricsClient } from "../injection/metrics/MetricsClient"
import { emitAPIMetrics } from "../metrics/MetricsHelper"

/**
 * Creates a reservation in the schedule table.
 */
export class CreateReservation {
    public static NAME: string = "create reservation"

    private readonly scheduleTable: ScheduleTable
    private readonly userTable: UserTable
    private readonly transactionsTable: TransactionsTable
    private readonly metrics?: MetricsClient

    public constructor(client: DBClient, metrics?: MetricsClient) {
        this.scheduleTable = new ScheduleTable(client)
        this.userTable = new UserTable(client)
        this.transactionsTable = new TransactionsTable(client)
        this.metrics = metrics
    }

    public router(number: string, request: string, scratch?: CreateReservationInput): string | Promise<string> {
        if (scratch === undefined) {
            return this.transactionsTable.create(number, CreateReservation.NAME)
                .then(() => "IDs of Items (separated by spaces):")
        } else if (scratch.ids === undefined) {
            const ids: string[] = request.split(/(\s+)/)
                .filter((str: string) => str.trim().length > 0)
                .map((str: string) => str.toLowerCase().trim())
            return this.transactionsTable.appendToScratch(number, "ids", ids)
                .then(() => "Name of intended borrower:")
        } else if (scratch.borrower === undefined) {
            return this.transactionsTable.appendToScratch(number, "borrower", request)
                .then(() => "Start time of reservation in timestamp numbers (Ex: 1747756966 for 2025 May 20 9:02:51AM)")
        } else if (scratch.startTime === undefined) {
            return this.transactionsTable.appendToScratch(number, "startTime", parseInt(request))
                .then(() => "End time of reservation in timestamp numbers (Ex: 1747756966 for 2025 May 20 9:02:51AM)")
        } else if (scratch.endTime === undefined) {
            return this.transactionsTable.appendToScratch(number, "endTime", parseInt(request))
                .then(() => "Optional notes to leave about this action:")
        } else {
            scratch.notes = request
            return this.transactionsTable.delete(number)
                .then(() => this.execute(scratch))
                .then((id: string) => `Created reservation with reservation ID: ${id}`)
        }
    }

    /**
     * Required params in scratch object:
     * @param borrower Name of borrower
     * @param ids IDs of Items
     * @param startTime: number,
     * @param endTime: number,
     * @param notes Notes about this action
     */
     public execute(input: CreateReservationInput): Promise<string> {
        return emitAPIMetrics(
            () => {
                return this.performAllFVAs(input)
                .then(() => this.getUniqueId(input.ids[0].toString()))
                .then((id: string) => {
                    // Index first, row second (GH-464): the listing reads the user's `reserved` index, so
                    // a stray index id with no row is skipped harmlessly, whereas a row with no index id
                    // is invisible to the listing yet still blocks borrows. If the row write fails, the id
                    // is taken back out of the index (best effort; never masks the original error).
                    return this.userTable.addReserved(input.borrower, id)
                        .then(() => this.scheduleTable
                            .create(id, input.borrower, input.ids, input.startTime, input.endTime, input.notes)
                            .catch((error: unknown) => this.rollbackIndex(input.borrower, id)
                                .then((): string => { throw error }))
                        )
                        .then(() => id)
                })
            },
            CreateReservation.NAME, this.metrics
        )
    }

    /**
     * Best-effort undo of the index write after a failed row write. If the row did land (the failure
     * came after the put), the id stays in the index so the row is not orphaned. Never rejects.
     */
    private rollbackIndex(borrower: string, id: string): Promise<void> {
        return this.scheduleTable.get(id)
            .then((row: ScheduleSchema) => row ? undefined : this.userTable.removeReserved(borrower, id))
            .then((): void => undefined, (): void => undefined)
    }

    /**
     * @private Generates random unique Id
     * @param id Random Id generator
     */
    public getUniqueId(name: string): Promise<string> {
        const curEpochMs: number = Date.now()
        const id: string = `${curEpochMs}-${name}`

        return this.scheduleTable.get(id)
            .then((item: ScheduleSchema) => {
                if (item) {
                    // Schedule ID not unique, try again
                    return this.getUniqueId(name)
                } else {
                    // Schedule ID is unique
                    return id;
                }
            })
    }

    private performAllFVAs(input: CreateReservationInput): Promise<void> {
        return new Promise((resolve, reject) => {
            if (input.borrower == undefined) {
                reject(new Error("Missing required field 'borrower'"))
            } else if (input.ids == undefined) {
                reject(new Error("Missing required field 'ids'"))
            } else if (input.startTime == undefined) {
                reject(new Error("Missing required field 'startTime'"))
            } else if (Number.isNaN(new Date (input.startTime).getTime())) {
                reject(new Error(`Date format incorrect for 'startTime' ${input.startTime}`))
            } else if (input.endTime == undefined) {
                reject(new Error("Missing required field 'endTime'"))
            } else if (Number.isNaN(new Date (input.endTime).getTime())) {
                reject(new Error(`Date format incorrect for 'endTime' ${input.endTime}`))
            }
            resolve()
        })
    }
}

export interface CreateReservationInput {
    borrower?:string,
    ids?: string[],
    startTime?: number,
    endTime?: number,
    notes?: string
}