import {createServer} from 'vite';
import {MemoryRouter} from 'react-router-dom';
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {Provider} from 'react-redux';import {configureStore} from '@reduxjs/toolkit';import assert from 'node:assert/strict';
globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
const vite=await createServer({plugins:[{name:'free-line-ssr-test-env',enforce:'pre',transform(code,id,options){if(options?.ssr&&id.endsWith('/BonFormModal.tsx'))return code.replace("(import.meta as any)?.env?.VITE_API_BASE_URL","''");}}],server:{middlewareMode:true},appType:'custom'});
try{
 const {default:Print}=await vite.ssrLoadModule('/src/components/BonPrintTemplate.tsx');
 const store=configureStore({reducer:{auth:()=>({user:{id:1,role:'PDG'}})}});
 for(const type of ['Commande','Sortie','Comptant','Devis','Avoir','AvoirComptant','AvoirFournisseur','AvoirEcommerce','Vehicule','Charge','AvoirCharge']){
  const bon={id:1,type,numero:'TEST',date_creation:'2026-11-20',montant_total:30,items:[{id:'free-1-0',line_mode:'detail',designation:'PrestationLibreFixture',designation_custom:'PrestationLibreFixture',product_id:null,quantite:2,prix_unitaire:15,total:30,unite:'pièce'}]};
  const markup=renderToStaticMarkup(React.createElement(Provider,{store},React.createElement(Print,{bon,internalPricesVisible:true,showDesignationLangSelect:false})));
  assert.ok(markup.includes('PrestationLibreFixture'),type+' designation');assert.ok(markup.includes('15.00'),type+' unit price');assert.ok(markup.includes('30.00'),type+' total');assert.ok(!markup.includes('free-1-0'),type+' must not print an internal ID');
 }
 const {api}=await vite.ssrLoadModule('/src/store/api/apiSlice.ts');
 const {default:Form}=await vite.ssrLoadModule('/src/components/BonFormModal.tsx');
 const formStore=configureStore({reducer:{auth:()=>({user:{id:1,role:'PDG'},token:'fixture',isAuthenticated:true}),[api.reducerPath]:api.reducer},middleware:get=>get().concat(api.middleware)});
 for(const type of ['Commande','Sortie','Comptant','Devis','Avoir','AvoirComptant','AvoirFournisseur','AvoirEcommerce','Vehicule']){
  const initialValues={id:1,type,statut:'En attente',date_creation:'2026-11-20',montant_total:30,items:[{id:'free-1-0',line_mode:'detail',designation:'PrestationLibreFixture',designation_custom:'PrestationLibreFixture',product_id:null,quantite:2,prix_unitaire:15,total:30}]};
  const markup=renderToStaticMarkup(React.createElement(Provider,{store:formStore},React.createElement(MemoryRouter,null,React.createElement(Form,{isOpen:true,onClose(){},currentTab:type,initialValues}))));
  assert.ok(markup.includes('Ajouter ligne détaillée'),type+' free-line button');assert.ok(markup.includes('PrestationLibreFixture'),type+' reopens saved free description');assert.ok(markup.includes('sans mouvement de stock'),type+' stock-free label');
 }
 console.log('FORM_OK: all nine existing forms expose and reopen free lines');
 console.log('PRINT_OK: free lines render with description, quantity, price and total for all 11 bon types');
}finally{await vite.close();}
