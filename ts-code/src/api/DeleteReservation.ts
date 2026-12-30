import { ScheduleTable } from "../db/ScheduleTable"
import { UserTable } from "../db/UserTable"
import { TransactionsTable } from "../db/TransactionsTable"
import { ScheduleSchema } from "../db/Schemas"
import { DBClient } from "../injection/db/DBClient"
import { MetricsClient } from "../injection/metrics/MetricsClient"
import { emitAPIMetrics } from "../metrics/MetricsHelper"

/**
 * Deletes specified reservation
 */
export class DeleteReservation {
    public static NAME: string = "delete reservation"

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

    public router(number: string, request: string, scratch?: DeleteReservationInput): string | Promise<string> {
        if (scratch === undefined) {
            return this.transactionsTable.create(number, DeleteReservation.NAME)
                .then(() => "ID of reservation:")
        } else {
            scratch.id = request
            return this.transactionsTable.delete(number)
                .then(() => this.execute(scratch))
        }
    }

    /**
     * Required params in scratch object:
     * @param id ID of reservation
     */
    public execute(input: DeleteReservationInput): Promise<string> {
        return emitAPIMetrics(
            () => {
                    return this.performAllFVAs(input)
                        .then(() => this.scheduleTable.get(input.id))
                        .then((schedule: ScheduleSchema) => {
                            if (!schedule && input.borrower) {
                                // The row is already gone (e.g. an earlier delete stopped before the index
                                // step): the row no longer says whose index holds the id, so the caller
                                // names the borrower and the index entry is still cleaned up (GH-464).
                                return this.userTable.removeReserved(input.borrower, input.id)
                            }
                            return this.scheduleTable.delete(input.id)
                                .then(() => this.userTable.removeReserved(schedule.borrower, input.id))
                        })
                        .then(() => `Successfully deleted reservation '${input.id.toString()}'.`)
            },
            DeleteReservation.NAME, this.metrics
        )
    }

    private performAllFVAs(input: DeleteReservationInput): Promise<void> {
        return new Promise((resolve, reject) => {
            if (input.id == undefined) {
                reject(new Error("Missing required field 'id'"))
            }
            resolve()
        })
    }
}

export interface DeleteReservationInput {
    id?: string,
    /** Only used when the schedule row is already gone, to still clear the borrower's index entry. */
    borrower?: string
}