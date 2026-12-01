import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session || session.user?.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const { packageId } = await req.json()
    if (!packageId) return NextResponse.json({ error: 'packageId required' }, { status: 400 })
    await prisma.package.delete({ where: { id: packageId } })
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[delete-package]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
