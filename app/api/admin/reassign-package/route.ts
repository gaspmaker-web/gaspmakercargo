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
    const { packageId, newUserEmail } = await req.json()
    if (!packageId || !newUserEmail) {
      return NextResponse.json({ error: 'packageId and newUserEmail required' }, { status: 400 })
    }
    const newUser = await prisma.user.findUnique({ where: { email: newUserEmail }, select: { id: true, name: true, email: true, suiteNo: true } })
    if (!newUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    const updated = await prisma.package.update({
      where: { id: packageId },
      data: { userId: newUser.id },
    })
    return NextResponse.json({ success: true, package: updated, newUser })
  } catch (err) {
    console.error('[reassign-package]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
