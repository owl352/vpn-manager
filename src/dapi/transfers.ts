// Temporary: decoding for transitions read via src/dapi/blocks.ts.
import { IdentityCreditTransferWASM, StateTransitionWASM } from 'pshenmic-dpp';
import type { OwnerTransaction } from './blocks.ts';

export interface CreditTransfer {
  hash: string;
  code: number;
  senderId: string;
  recipientId: string;
  amount: bigint;
}

/** Decodes an identity credit transfer, or returns null for any other transition type. */
export function decodeCreditTransfer(transaction: OwnerTransaction): CreditTransfer | null {
  const transition = StateTransitionWASM.fromBytes(transaction.stateTransition);
  if (transition.getActionType() !== 'IDENTITY_CREDIT_TRANSFER') {
    return null;
  }
  const transfer = IdentityCreditTransferWASM.fromStateTransition(transition);
  return {
    hash: Buffer.from(transaction.hash).toString('hex'),
    code: transaction.code,
    senderId: transfer.senderId.base58(),
    recipientId: transfer.recipientId.base58(),
    amount: transfer.amount,
  };
}
