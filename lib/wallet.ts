import type { Prisma } from '@prisma/client';

/**
 * Mueve la billetera redondeando SIEMPRE a centavos dentro de la base,
 * para que los decimales flotantes no se acumulen (6.43999999999997).
 * Acepta el cliente normal de Prisma o el de una transacción.
 */
type Db = Prisma.TransactionClient;

/**
 * Resta `amount`. Por defecto devuelve false (sin tocar nada) si el saldo no alcanza.
 * Con `allowNegative: true` resta aunque el saldo no alcance (solo redondea).
 */
export async function debitWallet(
  db: Db,
  userId: string,
  amount: number,
  opts?: { allowNegative?: boolean }
): Promise<boolean> {
  const n = opts?.allowNegative
    ? await db.$executeRaw`
        UPDATE "User"
        SET "walletBalance" = ROUND(("walletBalance"::numeric - ${amount}::numeric), 2)
        WHERE id = ${userId}
      `
    : await db.$executeRaw`
        UPDATE "User"
        SET "walletBalance" = ROUND(("walletBalance"::numeric - ${amount}::numeric), 2)
        WHERE id = ${userId}
          AND ROUND("walletBalance"::numeric, 2) >= ${amount}::numeric
      `;
  return Number(n) > 0;
}

/** Suma `amount`. Devuelve false si el usuario no existe. */
export async function creditWallet(db: Db, userId: string, amount: number): Promise<boolean> {
  const n = await db.$executeRaw`
    UPDATE "User"
    SET "walletBalance" = ROUND(("walletBalance"::numeric + ${amount}::numeric), 2)
    WHERE id = ${userId}
  `;
  return Number(n) > 0;
}