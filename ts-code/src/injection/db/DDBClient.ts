import { DBClient } from "./DBClient"
import { DynamoDBClient, DynamoDBClientConfig } from "@aws-sdk/client-dynamodb"
import {
    DynamoDBDocumentClient, TranslateConfig,
    DeleteCommand, DeleteCommandInput, DeleteCommandOutput,
    GetCommand, GetCommandInput, GetCommandOutput,
    PutCommand, PutCommandInput, PutCommandOutput,
    UpdateCommand, UpdateCommandInput, UpdateCommandOutput,
    ScanCommand, ScanCommandInput, ScanCommandOutput
} from "@aws-sdk/lib-dynamodb"

/**
 * Retry settings for every DynamoDB call (GH-405). alpha's tables are provisioned at 1 RCU/1 WCU,
 * so bursts of reads routinely get ProvisionedThroughputExceededException; the SDK default is 3
 * attempts with no client-side rate limiting, which isn't enough to ride that out. "adaptive"
 * mode backs off exponentially and also slows our own request rate once throttling is seen.
 * GH-466: 6 attempts still let throttle bursts reach the UI in the e2e run. The SDK waits a random
 * delay up to min(20s, 100ms * 2^attempt) between attempts, so the worst-case total is about 6s for
 * 6 attempts, 12.6s for 7 and 25.4s for 8; 7 is the most that stays inside the Lambda's 25s timeout.
 */
export const DEFAULT_DDB_CONFIG: DynamoDBClientConfig = {
    maxAttempts: 7,
    retryMode: "adaptive"
}

export class DDBClient implements DBClient {
    private readonly docClient: DynamoDBDocumentClient

    public constructor(options?: DynamoDBClientConfig, translateConfig?: TranslateConfig) {
        this.docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ ...DEFAULT_DDB_CONFIG, ...options }), translateConfig)
    }

    public delete(params: DeleteCommandInput): Promise<DeleteCommandOutput> {
        return this.docClient.send(new DeleteCommand(params))
    }

    public get(params: GetCommandInput): Promise<GetCommandOutput> {
        return this.docClient.send(new GetCommand(params))
    }

    public put(params: PutCommandInput): Promise<PutCommandOutput> {
        return this.docClient.send(new PutCommand(params))
    }

    public update(params: UpdateCommandInput): Promise<UpdateCommandOutput> {
        return this.docClient.send(new UpdateCommand(params))
    }

    public scan(params: ScanCommandInput): Promise<ScanCommandOutput> {
        return this.docClient.send(new ScanCommand(params))
    }
}
