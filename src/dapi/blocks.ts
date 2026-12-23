// Temporary: DAPI block endpoints (platform v5.1.0+) missing from dash-platform-sdk 1.7.0.
// Delete this folder once the SDK exposes them; requests reuse the SDK's grpc pool.
import type { DashPlatformSDK } from 'dash-platform-sdk';
import { LongType, MessageType, ScalarType } from '@protobuf-ts/runtime';

export interface OwnerTransaction {
  stateTransition: Uint8Array;
  hash: Uint8Array;
  /** 0 if the transition executed, otherwise the error code it paid for. */
  code: number;
}

export interface PlatformBlock {
  height: bigint;
  timeMs: bigint;
  transactions: OwnerTransaction[];
}

const Transaction = new MessageType('OwnerTransaction', [
  { no: 1, name: 'state_transition', kind: 'scalar', T: ScalarType.BYTES },
  { no: 2, name: 'hash', kind: 'scalar', T: ScalarType.BYTES },
  { no: 3, name: 'code', kind: 'scalar', T: ScalarType.UINT32 },
]);
const OwnerTxRequestV0 = new MessageType('GetOwnerTransactionsInBlockRequestV0', [
  { no: 1, name: 'height', kind: 'scalar', T: ScalarType.UINT64, L: LongType.BIGINT },
  { no: 2, name: 'owner_id', kind: 'scalar', T: ScalarType.BYTES },
  { no: 3, name: 'prove', kind: 'scalar', T: ScalarType.BOOL },
]);
const OwnerTxRequest = new MessageType('GetOwnerTransactionsInBlockRequest', [
  { no: 1, name: 'v0', kind: 'message', T: () => OwnerTxRequestV0 },
]);
const OwnerTxResponseV0 = new MessageType('GetOwnerTransactionsInBlockResponseV0', [
  { no: 1, name: 'transactions', kind: 'message', repeat: 2, T: () => Transaction },
]);
const OwnerTxResponse = new MessageType('GetOwnerTransactionsInBlockResponse', [
  { no: 1, name: 'v0', kind: 'message', T: () => OwnerTxResponseV0 },
]);
const BlocksRequestV0 = new MessageType('GetBlocksRequestV0', [
  { no: 1, name: 'start_height', kind: 'scalar', T: ScalarType.UINT64, L: LongType.BIGINT },
  { no: 2, name: 'count', kind: 'scalar', T: ScalarType.UINT32 },
  { no: 3, name: 'prove', kind: 'scalar', T: ScalarType.BOOL },
]);
const BlocksRequest = new MessageType('GetBlocksRequest', [
  { no: 1, name: 'v0', kind: 'message', T: () => BlocksRequestV0 },
]);
const Block = new MessageType('Block', [
  { no: 1, name: 'height', kind: 'scalar', T: ScalarType.UINT64, L: LongType.BIGINT },
  { no: 3, name: 'time_ms', kind: 'scalar', T: ScalarType.UINT64, L: LongType.BIGINT },
  { no: 7, name: 'transactions', kind: 'message', repeat: 2, T: () => Transaction },
]);
const BlocksResponseV0 = new MessageType('GetBlocksResponseV0', [
  { no: 1, name: 'blocks', kind: 'message', repeat: 2, T: () => Block },
]);
const BlocksResponse = new MessageType('GetBlocksResponse', [
  { no: 1, name: 'v0', kind: 'message', T: () => BlocksResponseV0 },
]);

async function unary(sdk: DashPlatformSDK, name: string, I: MessageType<any>, O: MessageType<any>, input: object): Promise<any> {
  const client = await sdk.grpcPool.getClient();
  const transport = (client as any)._transport; // the generated client keeps it private
  const method = { name, service: { typeName: 'org.dash.platform.dapi.v0.Platform' }, I, O, options: {} };
  const call = transport.unary(method, I.create(input), transport.mergeOptions({}));
  return await call.response;
}

// prove=false: a missed transfer only lands a refund in manual review, never double-pays.
export async function getOwnerTransactionsInBlock(sdk: DashPlatformSDK, height: bigint, ownerId: Uint8Array): Promise<OwnerTransaction[]> {
  const response = await unary(sdk, 'getOwnerTransactionsInBlock', OwnerTxRequest, OwnerTxResponse, {
    v0: { height, ownerId, prove: false },
  });
  return response.v0?.transactions ?? [];
}

// Heavily rate-limited per IP: use sparingly.
export async function getBlocks(sdk: DashPlatformSDK, startHeight: bigint, count: number): Promise<PlatformBlock[]> {
  const response = await unary(sdk, 'getBlocks', BlocksRequest, BlocksResponse, {
    v0: { startHeight, count, prove: false },
  });
  return response.v0?.blocks ?? [];
}
