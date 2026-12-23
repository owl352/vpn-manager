import { IdentifierWASM, IdentityCreditTransferWASM } from 'pshenmic-dpp';
import type { OwnerTransaction } from '../../src/dapi/blocks.ts';

/** A real serialized credit transfer, as the block endpoints return it. */
export function creditTransferTransaction(
  senderId: string,
  recipientId: string,
  amount: bigint,
  nonce = 1n,
  code = 0,
): OwnerTransaction {
  const transition = new IdentityCreditTransferWASM(
    IdentifierWASM.fromBase58(senderId),
    amount,
    IdentifierWASM.fromBase58(recipientId),
    nonce,
  ).toStateTransition();
  return {
    stateTransition: transition.bytes(),
    hash: Buffer.from(transition.hash(false), 'hex'),
    code,
  };
}
