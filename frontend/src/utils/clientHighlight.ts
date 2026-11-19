type ClientFlags = {
  client_taoufik?: boolean | number | string | null;
  ne_repond_pas?: boolean | number | null;
  bloque?: boolean | number | null;
};
export const isClientTaoufik = (client: ClientFlags) => Boolean(Number(client.client_taoufik ?? 0));
export function getClientHighlight(client: ClientFlags, commentsOpen = false) {
  const taoufik = isClientTaoufik(client);
  const noResponse = Boolean(Number(client.ne_repond_pas ?? 0));
  const blocked = Boolean(Number(client.bloque ?? 0));
  return {
    row: taoufik ? 'bg-purple-100 hover:bg-purple-200' : noResponse ? 'bg-orange-100 hover:bg-orange-200' : blocked ? 'bg-red-100 hover:bg-red-200' : commentsOpen ? 'bg-indigo-50' : 'hover:bg-blue-50',
    card: taoufik ? 'border-purple-300 bg-purple-100' : noResponse ? 'border-orange-300 bg-orange-100' : blocked ? 'border-red-200 bg-red-50/60' : 'border-gray-200 bg-white',
    total: taoufik ? 'bg-purple-100 border-purple-200' : noResponse ? 'border-orange-200' : 'bg-yellow-50/60 border-yellow-100',
  };
}
