// Local-only UI harness: synthetic orders, no application database or credentials.
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import { Server } from 'socket.io';

const orders = [];
let nextId = 1;
const vite = await createViteServer({ define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('http://127.0.0.1:5189') }, server: { middlewareMode: true }, appType: 'custom' });
const html = `<!doctype html><html lang="fr"><head><meta charset="UTF-8"><title>Notifications commandes : test local</title></head><body>
<div id="root"></div><script type="module">
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { apiSlice } from '/src/store/api/apiSlice.ts';
import auth from '/src/store/slices/authSlice.ts';
import { initializeSocket } from '/src/store/api/socketService.ts';
import Bell from '/src/components/EcommerceOrderNotificationBell.tsx';
import '/src/index.css';
window.__audiblePlays=0;
const originalPlay=HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play=function(){if(this.volume>0&&!this.muted)window.__audiblePlays++;return originalPlay.call(this)};
const role=new URLSearchParams(location.search).get('role')||'PDG';
const store=configureStore({reducer:{auth,[apiSlice.reducerPath]:apiSlice.reducer},middleware:get=>get().concat(apiSlice.middleware),preloadedState:{auth:{user:{id:1,role,cin:'TEST',nom_complet:'Compte test'},token:'test',isAuthenticated:true,passwordChangeRequired:false}}});
initializeSocket('test',store.dispatch,role);
const h=React.createElement;
createRoot(document.getElementById('root')).render(h(Provider,{store},h('main',{className:'p-6'},h('h1',null,'Test local des notifications'),h(Bell),h('button',{onClick:()=>fetch('/__test/order',{method:'POST',body:'client'})},'Simuler commande client'),h('button',{onClick:()=>fetch('/__test/order',{method:'POST',body:'guest'})},'Simuler commande invitée'),h('button',{onClick:()=>fetch('/__test/repeat',{method:'POST'})},'Rejouer le dernier évènement'))));
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const json = body => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  if (req.url?.startsWith('/__notification-preview')) {
    res.setHeader('Content-Type', 'text/html');
    return res.end(await vite.transformIndexHtml('/__notification-preview', html));
  }
  if (req.url === '/__test/order') {
    let kind = ''; for await (const chunk of req) kind += chunk;
    const id = nextId++;
    const order = { order_id: id, order_number: `ECO-TEST-${id}`, customer_name: kind === 'guest' ? null : 'Client connecté', total_amount: 125, status: 'pending', created_at: new Date().toISOString(), read_at: null };
    orders.unshift(order); io.emit('ecommerce-order:created', { order_id: id });
    return json({ ok: true });
  }
  if (req.url === '/__test/repeat') { io.emit('ecommerce-order:created', { order_id: orders[0]?.order_id }); return json({ ok: true }); }
  if (req.url?.startsWith('/api/ecommerce/order-notifications/read')) {
    let body = ''; for await (const chunk of req) body += chunk;
    const id = body ? JSON.parse(body).order_id : undefined;
    for (const order of orders) if (!id || order.order_id === id) order.read_at = new Date().toISOString();
    return json({ success: true });
  }
  if (req.url === '/api/ecommerce/order-notifications') return json({ unread_count: orders.filter(order => !order.read_at).length, orders });
  if (req.url?.startsWith('/api/')) return json({ toggles: { showEcommerceBons: true } });
  vite.middlewares(req, res);
});
const io = new Server(server);
server.listen(5189, '127.0.0.1', () => console.log('UI test harness http://127.0.0.1:5189/__notification-preview'));
