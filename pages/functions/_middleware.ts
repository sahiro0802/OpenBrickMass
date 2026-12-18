// Default closed before owner approves launch. Never set OBM_PUBLIC to 1 until approval.
interface PreviewEnv { OBM_PUBLIC?: string; OBM_PREVIEW_PASSWORD?: string }
const encoder = new TextEncoder();
async function hash(s: string) { return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(s))); }
async function equal(a: string, b: string) {
  const x = await hash(a), y = await hash(b); let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}
export const onRequest: PagesFunction<PreviewEnv> = async ({request, env, next}) => {
  if (env.OBM_PUBLIC !== '1') {
    if (!env.OBM_PREVIEW_PASSWORD || env.OBM_PREVIEW_PASSWORD.length < 24) return new Response('Private preview is not configured.', {status: 503, headers: {'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}});
    const auth = request.headers.get('Authorization') ?? '';
    let pass = '';
    try { if (auth.startsWith('Basic ')) { const decoded = atob(auth.slice(6)); const separator = decoded.indexOf(':'); if (decoded.slice(0, separator) === 'obm') pass = decoded.slice(separator+1); } } catch {}
    if (!await equal(pass, env.OBM_PREVIEW_PASSWORD)) return new Response('Private preview', {status:401,headers:{'WWW-Authenticate':'Basic realm="OBM private preview", charset="UTF-8"','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}});
  }
  const response = await next();
  if(env.OBM_PUBLIC === '1') return response;
  const headers = new Headers(response.headers); headers.set('Cache-Control','private, no-store'); headers.set('X-Robots-Tag','noindex, nofollow');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
};
