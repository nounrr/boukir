import {createServer} from 'vite';
import {MemoryRouter} from 'react-router-dom';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import assert from 'node:assert/strict';
globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
const vite=await createServer({optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'});
try {
 const {api}=await vite.ssrLoadModule('/src/store/api/apiSlice.ts');
 await vite.ssrLoadModule('/src/store/api/pointageApi.ts');
 const {default:Panel,DailyPresenceTable}=await vite.ssrLoadModule('/src/components/absences/PointagePanel.tsx');
 const store=configureStore({reducer:{auth:()=>({user:{id:1,role:'PDG'},token:'fixture',isAuthenticated:true}),[api.reducerPath]:api.reducer},middleware:get=>get().concat(api.middleware)});
 const row={key:'1:2026-11-20',employe_id:1,nom_complet:'FixtureEmployee',cin:'FIXTURE',role:'Employé',date_pointage:'2026-11-20',obligatoire:true,statut:'termine',entree:'07:45:00',sortie:'17:00:00',temps_travail_minutes:555,temps_en_cours:false,en_retard:true,retard_minutes:15,anomalies:[],passages_count:2,absence_saisie:null};
 await store.dispatch(api.util.upsertQueryData('getPointageArrivalSettings',undefined,{heure_entree_reference:'07:30'}));
 await store.dispatch(api.util.upsertQueryData('getDailyPresence',{month:'2026-11',day:undefined,employe_id:undefined,status:undefined,search:undefined,page:1},{data:[row],today:'2026-11-20',timezone:'Africa/Casablanca',heure_entree_reference:'07:30',summary:{absent:0,present:0,termine:1,retards:1,temps_travail_minutes:555},pagination:{page:1,limit:50,total:1},unassigned_count:0,employees:[{id:1,nom_complet:'FixtureEmployee',cin:'FIXTURE'}]}));
 const render=element=>renderToStaticMarkup(React.createElement(Provider,{store},React.createElement(MemoryRouter,null,element)));
 const markup=render(React.createElement(Panel,{month:'2026-11',onMonthChange:()=>{},canConfigure:true}));
 for(const label of ['Heure d’arrivée attendue','value="07:30"','Enregistrer','FixtureEmployee','En retard','0 h 15','Travail terminé','option value="retard"']) assert.ok(markup.includes(label),label);
 const readonly=render(React.createElement(Panel,{month:'2026-11',onMonthChange:()=>{},canConfigure:false}));
 assert.ok(!readonly.includes('Enregistrer'));
 const ontime=render(React.createElement(DailyPresenceTable,{rows:[{...row,en_retard:false,retard_minutes:0,entree:'07:30:00'}]}));
 assert.ok(!ontime.includes('En retard'));
 store.dispatch(api.util.resetApiState());
 console.log('POINTAGE_ARRIVAL_UI_OK: configurable time, completed employee delay and on-time display');
}finally{await vite.close();}
