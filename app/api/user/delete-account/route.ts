import { NextResponse } from 'next/server';
import { getMobileUser } from '@/lib/getMobileUser';
import { getTenantStripe } from '@/lib/stripe';
import { deleteStoredFile } from '@/lib/delete-stored-file';
import {
  DELETABLE_ROLES, BLOCKING_STATUSES, ANONYMIZED_NAME, DELETED_ROLE, deletedEmail, mailboxRetentionEnd,
} from '@/lib/account-deletion';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const prisma = (await import('@/lib/prisma')).default;
    const bcrypt = (await import('bcryptjs')).default;
    const { auth } = await import('@/auth');
    const session = await auth();
    const mobileUser = await getMobileUser(req);
    const userId = session?.user?.id || mobileUser?.id;
    if (!userId) return NextResponse.json({ code: 'UNAUTHENTICATED' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const password = typeof body.password === 'string' ? body.password : '';

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, role: true, password: true, stripeCustomerId: true, image: true,
        b2bAccount: { select: { creditUsed: true, logoUrl: true } },
        mailboxSubscription: {
          select: {
            status: true, updatedAt: true, uspsForm1583Url: true, primaryIdUrl: true, secondaryIdUrl: true,
            additionalRecipients: { select: { uspsForm1583Url: true, primaryIdUrl: true, secondaryIdUrl: true } },
          },
        },
      },
    });
    if (!user) return NextResponse.json({ code: 'NOT_FOUND' }, { status: 404 });
    if (!DELETABLE_ROLES.includes(user.role)) {
      return NextResponse.json({ code: 'ROLE_NOT_ALLOWED' }, { status: 403 });
    }

    // Confirmación: contraseña si la cuenta tiene; si no, confirmación explícita.
    if (user.password) {
      const ok = password && (await bcrypt.compare(password, user.password));
      if (!ok) return NextResponse.json({ code: 'WRONG_PASSWORD' }, { status: 401 });
    } else if (body.confirm !== true) {
      return NextResponse.json({ code: 'CONFIRM_REQUIRED' }, { status: 400 });
    }

    // Bloqueos: nada en curso.
    const [shipments, packages, pickups, shoppers] = await Promise.all([
      prisma.consolidatedShipment.count({ where: { userId, status: { in: [...BLOCKING_STATUSES.consolidatedShipment] } } }),
      prisma.package.count({ where: { userId, status: { in: [...BLOCKING_STATUSES.package] } } }),
      prisma.pickupRequest.count({ where: { userId, status: { in: [...BLOCKING_STATUSES.pickupRequest] } } }),
      prisma.shopperOrder.count({ where: { userId, status: { in: [...BLOCKING_STATUSES.shopperOrder] } } }),
    ]);
    if (shipments + packages + pickups + shoppers > 0) {
      return NextResponse.json(
        { code: 'ACTIVE_ORDERS', details: { shipments, packages, pickups, shoppers } },
        { status: 409 },
      );
    }
    if (user.mailboxSubscription?.status === 'ACTIVE') {
      return NextResponse.json({ code: 'ACTIVE_MAILBOX' }, { status: 409 });
    }
    if ((user.b2bAccount?.creditUsed ?? 0) > 0) {
      return NextResponse.json({ code: 'B2B_BALANCE' }, { status: 409 });
    }

    // Archivos a borrar después de anonimizar (se leen antes de vaciar las filas).
    const vehicles = await prisma.driverVehicle.findMany({
      where: { driverId: userId },
      select: { vehiclePhotoUrl: true, insuranceUrl: true, driverLicenseUrl: true, driverLicenseBackUrl: true },
    });
    const mailItems = await prisma.mailItem.findMany({
      where: { userId },
      select: { envelopeImageUrl: true, scannedDocUrl: true },
    });
    // Buzón: los documentos USPS se conservan el plazo de lib/account-deletion.ts tras el cierre.
    // Si el plazo sigue abierto se dejan intactos y los borra /api/cron/purge-mailbox-records.
    const sub = user.mailboxSubscription;
    const retainUntil = sub ? mailboxRetentionEnd(sub.status, sub.updatedAt) : null;
    const keepMailboxFiles = !!retainUntil && retainUntil > new Date();
    const mailboxFileUrls: (string | null | undefined)[] = keepMailboxFiles || !sub ? [] : [
      sub.uspsForm1583Url, sub.primaryIdUrl, sub.secondaryIdUrl,
      ...sub.additionalRecipients.flatMap(x => [x.uspsForm1583Url, x.primaryIdUrl, x.secondaryIdUrl]),
    ];
    const fileUrls: (string | null | undefined)[] = [
      user.image,
      user.b2bAccount?.logoUrl,
      ...mailboxFileUrls,
      ...mailItems.flatMap(m => [m.envelopeImageUrl, m.scannedDocUrl]),
      ...vehicles.flatMap(v => [v.vehiclePhotoUrl, v.insuranceUrl, v.driverLicenseUrl, v.driverLicenseBackUrl]),
    ];
    const stripeCustomerId = user.stripeCustomerId;

    // 1) Base de datos: una sola transacción. Envíos y pagos se conservan sin datos personales.
    await prisma.$transaction([
      prisma.address.deleteMany({ where: { userId } }),
      prisma.paymentMethod.deleteMany({ where: { userId } }),
      prisma.notification.deleteMany({ where: { userId } }),
      prisma.driverSession.deleteMany({ where: { driverId: userId } }),
      prisma.driverVehicle.deleteMany({ where: { driverId: userId } }),
      ...(keepMailboxFiles ? [] : [
        prisma.mailboxSubscription.updateMany({
          where: { userId },
          data: { uspsForm1583Url: null, primaryIdUrl: null, secondaryIdUrl: null },
        }),
        prisma.additionalRecipient.updateMany({
          where: { subscription: { userId } },
          data: { fullName: ANONYMIZED_NAME, email: null, uspsForm1583Url: null, primaryIdUrl: null, secondaryIdUrl: null },
        }),
      ]),
      prisma.mailItem.updateMany({
        where: { userId },
        data: { envelopeImageUrl: '', scannedDocUrl: null, senderName: null },
      }),
      prisma.b2BAccount.updateMany({
        where: { userId },
        data: { businessName: ANONYMIZED_NAME, businessAddress: '', businessPhone: null, contactName: null, logoUrl: null, autoPayEnabled: false, status: 'CLOSED' },
      }),
      prisma.user.update({
        where: { id: userId },
        data: {
          name: ANONYMIZED_NAME, email: deletedEmail(userId), role: DELETED_ROLE,
          phone: null, dateOfBirth: null, address: null, cityZip: null, country: null,
          image: null, password: null, resetToken: null, resetTokenExpiry: null,
          stripeCustomerId: null, suiteNo: null, referralCode: null, referredBy: null,
          emailVerified: null, smsConsent: false, walletBalance: 0, shippingBalance: 0,
        },
      }),
    ]);

    // 2) Stripe y archivos: después, sin bloquear al usuario si algo falla (se deja en el log).
    if (stripeCustomerId) {
      try {
        const stripe = await getTenantStripe();
        await stripe.customers.del(stripeCustomerId);
      } catch (e) {
        console.error('delete-account: Stripe customer not deleted', stripeCustomerId, e);
      }
    }
      for (const url of fileUrls) {
      try {
        const deleted = await deleteStoredFile(url);
        if (!deleted) console.error('delete-account: file left in place (no credentials or unknown host)', url);
      } catch (e) {
        console.error('delete-account: file delete failed', url, e);
      }
    }

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error('delete-account: fatal error', error);
    return NextResponse.json({ code: 'SERVER_ERROR' }, { status: 500 });
  }
}