import { NextResponse } from 'next/server';
import { deleteStoredFile } from '@/lib/delete-stored-file';
import {
  DELETED_ROLE, ANONYMIZED_NAME, MAILBOX_RETENTION_MONTHS, MAILBOX_NEVER_OPENED_STATUSES,
} from '@/lib/account-deletion';

export const dynamic = 'force-dynamic';

// Borra los documentos USPS del buzón de cuentas ya eliminadas cuando termina el plazo de conservación.
export async function GET(req: Request) {
  const prisma = (await import('@/lib/prisma')).default;

  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  try {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - MAILBOX_RETENTION_MONTHS);
    const hasFile = [
      { uspsForm1583Url: { not: null } },
      { primaryIdUrl: { not: null } },
      { secondaryIdUrl: { not: null } },
    ];

    const subs = await prisma.mailboxSubscription.findMany({
      where: {
        user: { role: DELETED_ROLE },
        status: { notIn: [...MAILBOX_NEVER_OPENED_STATUSES] },
        updatedAt: { lt: cutoff },
        OR: [...hasFile, { additionalRecipients: { some: { OR: hasFile } } }],
      },
      select: {
        id: true, uspsForm1583Url: true, primaryIdUrl: true, secondaryIdUrl: true,
        additionalRecipients: { select: { uspsForm1583Url: true, primaryIdUrl: true, secondaryIdUrl: true } },
      },
    });

    let purged = 0;
    let pending = 0;
    for (const sub of subs) {
      const urls = [
        sub.uspsForm1583Url, sub.primaryIdUrl, sub.secondaryIdUrl,
        ...sub.additionalRecipients.flatMap(r => [r.uspsForm1583Url, r.primaryIdUrl, r.secondaryIdUrl]),
      ];
      let allDeleted = true;
      for (const url of urls) {
        try {
          if (!(await deleteStoredFile(url))) allDeleted = false;
        } catch (e) {
          allDeleted = false;
          console.error('purge-mailbox-records: file delete failed', url, e);
        }
      }
      // Si algún archivo no se pudo borrar, no se pierde su referencia: se reintenta mañana.
      if (!allDeleted) { pending++; continue; }
      await prisma.$transaction([
        prisma.mailboxSubscription.update({
          where: { id: sub.id },
          data: { uspsForm1583Url: null, primaryIdUrl: null, secondaryIdUrl: null },
        }),
        prisma.additionalRecipient.updateMany({
          where: { subscriptionId: sub.id },
          data: { fullName: ANONYMIZED_NAME, email: null, uspsForm1583Url: null, primaryIdUrl: null, secondaryIdUrl: null },
        }),
      ]);
      purged++;
    }

    return NextResponse.json({ checked: subs.length, purged, pending });
  } catch (error) {
    console.error('purge-mailbox-records: fatal error', error);
    return NextResponse.json({ error: 'SERVER_ERROR' }, { status: 500 });
  }
}
