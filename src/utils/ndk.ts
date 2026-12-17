import { createHmac, hkdfSync } from 'node:crypto';

export interface NdkDescriptor {
  ndk: 1;
  subject: string;
  purpose: string;
  profile: string;
  type: string;
}

const DESCRIPTOR_KEYS = ['ndk', 'profile', 'purpose', 'subject', 'type'];
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PROFILE_REGEX = /^[a-z0-9]+(?:[.:-][a-z0-9]+)*$/;
const SCHEME_REGEX = /^[a-z][a-z0-9+.-]*$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F-\u009F]/;

function validateSubject(subject: string): void {
  const length = Buffer.byteLength(subject, 'utf8');
  if (length < 1 || length > 1024) {
    throw new Error('NDK subject must be 1..1024 UTF-8 bytes');
  }
  const separator = subject.indexOf(':');
  if (separator < 0) {
    throw new Error('NDK subject must contain ":"');
  }
  if (!SCHEME_REGEX.test(subject.slice(0, separator))) {
    throw new Error('NDK subject has an invalid scheme');
  }
  if (CONTROL_CHAR_REGEX.test(subject)) {
    throw new Error('NDK subject must not contain control characters');
  }
  if (subject !== subject.trim()) {
    throw new Error('NDK subject must not have leading or trailing whitespace');
  }
  if (subject !== subject.normalize('NFC')) {
    throw new Error('NDK subject must be in Unicode NFC');
  }
}

function validateField(name: string, value: string, regex: RegExp, maxLength: number): void {
  if (value.length < 1 || value.length > maxLength || !regex.test(value)) {
    throw new Error(`Invalid NDK ${name}`);
  }
}

export function validateNdkDescriptor(descriptor: NdkDescriptor): void {
  if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) {
    throw new Error('NDK descriptor must be an object');
  }
  const keys = Object.keys(descriptor).sort();
  if (keys.length !== DESCRIPTOR_KEYS.length || keys.some((key, i) => key !== DESCRIPTOR_KEYS[i])) {
    throw new Error('NDK descriptor must have exactly: ndk, subject, purpose, profile, type');
  }
  if (descriptor.ndk !== 1) {
    throw new Error('NDK ndk must be the integer 1');
  }
  if (typeof descriptor.subject !== 'string') {
    throw new Error('NDK subject must be a string');
  }
  validateSubject(descriptor.subject);
  if (typeof descriptor.purpose !== 'string') {
    throw new Error('NDK purpose must be a string');
  }
  validateField('purpose', descriptor.purpose, SLUG_REGEX, 64);
  if (typeof descriptor.profile !== 'string') {
    throw new Error('NDK profile must be a string');
  }
  validateField('profile', descriptor.profile, PROFILE_REGEX, 128);
  if (typeof descriptor.type !== 'string') {
    throw new Error('NDK type must be a string');
  }
  validateField('type', descriptor.type, SLUG_REGEX, 64);
}

export function compileNdkLabels(descriptor: NdkDescriptor): string[] {
  validateNdkDescriptor(descriptor);
  return [
    `ndk:${descriptor.ndk}`,
    `subject:${descriptor.subject}`,
    `purpose:${descriptor.purpose}`,
    `profile:${descriptor.profile}`,
    `type:${descriptor.type}`,
  ];
}

// NDK-1 core: SLIP-0021 HMAC-SHA512 chain over the compiled labels.
export function deriveNdkSeed(masterSecret: Uint8Array, descriptor: NdkDescriptor): Uint8Array {
  const labels = compileNdkLabels(descriptor);
  let node = createHmac('sha512', Buffer.from('Symmetric key seed', 'utf8'))
    .update(Buffer.from(masterSecret))
    .digest();

  for (const label of labels) {
    node = createHmac('sha512', node.subarray(0, 32))
      .update(Buffer.concat([Buffer.from([0]), Buffer.from(label, 'utf8')]))
      .digest();
  }

  return new Uint8Array(node.subarray(32, 64));
}

// NDK Profiles §3.4: HKDF-SHA256 with empty salt/info (salt="" means HashLen zero bytes).
export function deriveNdkHkdfSha256(seed: Uint8Array, length = 32): Uint8Array {
  const okm = hkdfSync(
    'sha256',
    Buffer.from(seed),
    Buffer.alloc(0),
    Buffer.alloc(0),
    length,
  );
  return new Uint8Array(okm);
}
