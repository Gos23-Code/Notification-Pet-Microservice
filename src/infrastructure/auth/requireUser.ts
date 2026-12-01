import { NextRequest, NextResponse } from 'next/server';
import { verifyUserToken } from './jwtVerifier';

export class AuthError extends Error {}

/**
 * Lee `Authorization: Bearer <jwt>` y devuelve el userId (`sub`) del token.
 * Lanza AuthError si falta el token o no es válido.
 */
export async function requireUserId(request: NextRequest): Promise<string> {
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) {
    throw new AuthError('Token ausente');
  }
  try {
    const { userId } = await verifyUserToken(header.slice(7).trim());
    return userId;
  } catch {
    throw new AuthError('Token inválido o vencido');
  }
}

/** Respuesta 401 estándar para AuthError. */
export function unauthorizedResponse(error: unknown): NextResponse | null {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  return null;
}
