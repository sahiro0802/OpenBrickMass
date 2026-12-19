interface Env {
  OBM_API: Fetcher;
}
export const onRequest: PagesFunction<Env> = async ({ request, env }) =>
  env.OBM_API.fetch(request);
