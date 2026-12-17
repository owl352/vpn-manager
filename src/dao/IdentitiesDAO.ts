import type { DashPlatformSDK } from 'dash-platform-sdk';
import type { IdentityPublicKeyWASM } from 'pshenmic-dpp';

export default class IdentitiesDAO {
  private readonly sdk: DashPlatformSDK;

  constructor(sdk: DashPlatformSDK) {
    this.sdk = sdk;
  }

  async getPublicKeys(identityId: string, keyIds?: number[]): Promise<IdentityPublicKeyWASM[]> {
    return await this.sdk.identities.getIdentityPublicKeys(identityId, keyIds);
  }
}
