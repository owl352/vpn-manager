import type { OwnerTransaction } from '../../src/dapi/blocks.ts';

/** Fake DAPI chain: block time = height * 60s, tip 2000, canned owner transactions per height. */
export function fakeChain(transfersByHeight: Map<bigint, OwnerTransaction[]>, ownerTxError?: unknown) {
  const grpcPool = {
    getClient: async () => ({
      _transport: {
        mergeOptions: (options: any) => options ?? {},
        unary: (method: any, input: any) => {
          const v0 = input.v0;
          if (method.name === 'getOwnerTransactionsInBlock' && ownerTxError) throw ownerTxError;
          const response = method.name === 'getBlocks'
            ? { v0: { blocks: [{ height: v0.startHeight, timeMs: v0.startHeight * 60_000n, transactions: [] }] } }
            : { v0: { transactions: transfersByHeight.get(v0.height) ?? [] } };
          return { response: Promise.resolve(method.O.fromBinary(method.O.toBinary(response))) };
        },
      },
    }),
  };
  const node = { status: async () => ({ chain: { latestBlockHeight: '2000', earliestBlockHeight: '1' } }) };
  return { grpcPool, node };
}
