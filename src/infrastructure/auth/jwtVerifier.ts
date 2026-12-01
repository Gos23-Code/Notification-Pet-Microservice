import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

/**
 * Verifica el JWT RS256 emitido por el servicio User (ver CHANGES/CONTRATOS_COMPARTIDOS.md §1).
 * Las llaves públicas se obtienen de JWT_JWKS_URL y jose las cachea y refresca
 * cuando llega un `kid` desconocido.
 */

let jwks: JWTVerifyGetKey | null = null;

function getJwks(): JWTVerifyGetKey {
  if (!jwks) {
    const url = process.env.JWT_JWKS_URL;
    if (!url) {
      throw new Error('JWT_JWKS_URL no está definida');
    }
    jwks = createRemoteJWKSet(new URL(url));
  }
  return jwks;
}

export interface VerifiedUser {
  userId: string;
}

/**
 * Devuelve el `sub` del token (el userId del dueño). Lanza error si el token
 * es inválido, vencido, con otra firma, otro `iss` u otro `aud`.
 */
export async function verifyUserToken(token: string): Promise<VerifiedUser> {
  const issuer = process.env.JWT_ISSUER ?? 'myanimalog-user-service';
  const audience = process.env.JWT_AUDIENCE ?? 'myanimalog-api';

  const { payload } = await jwtVerify(token, getJwks(), {
    issuer,
    audience,
    algorithms: ['RS256'],
  });

  if (!payload.sub) {
    throw new Error('Token sin claim sub');
  }
  return { userId: payload.sub };
}
