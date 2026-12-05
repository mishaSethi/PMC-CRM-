import { passwordSchema } from "@/lib/auth/password-rules";

/** Letters and digits that cannot be mistaken for each other when read out or copied by hand. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomIndex(max: number): number {
  // Rejection sampling, so every character is equally likely.
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % max;
}

/**
 * A random temporary password such as "kQ7m-x3Pa-Hn9e-2RtW" (about 92 bits),
 * for an administrator to hand to a new user. Always meets the password rules.
 * Works in the browser and on the server.
 */
export function generateTemporaryPassword(): string {
  for (;;) {
    const groups = Array.from({ length: 4 }, () =>
      Array.from({ length: 4 }, () => ALPHABET[randomIndex(ALPHABET.length)]).join(""),
    );
    const password = groups.join("-");
    if (passwordSchema.safeParse(password).success) return password;
  }
}
