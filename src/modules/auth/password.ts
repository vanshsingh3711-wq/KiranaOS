import { hash, verify } from "@node-rs/argon2";

const ARGON2_OPTIONS = {
  // Algorithm.Argon2id = 2 (literal avoids const-enum error under isolatedModules)
  algorithm: 2,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

// Precomputed dummy Argon2id hash to equalize response timing when username is unknown.
const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$Y29uc3RhbnR0aW1lZHVtbXk$7aN5qP9b3nL4u8v1K2xJ9fH0dR6sW3mY5zQ1pT8eV4M";

export async function hashPassword(plainPassword: string): Promise<string> {
  return hash(plainPassword, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, plainPassword: string): Promise<boolean> {
  try {
    return await verify(passwordHash, plainPassword);
  } catch {
    return false;
  }
}

export async function verifyDummyPassword(plainPassword: string): Promise<void> {
  try {
    await verify(DUMMY_HASH, plainPassword);
  } catch {
    // Ignore format issues on timing-equalization check.
  }
}
