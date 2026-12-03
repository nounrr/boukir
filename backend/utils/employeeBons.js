import pool from '../db/pool.js';
import {normalizePermissionFlag} from './clientCollaborationPermissions.js';
export const canUseEmployeeBons=user=>Boolean(user?.role&&user.type_compte==null&&(user.role==='PDG'||normalizePermissionFlag(user.acces_bons_employes)));
export async function ensureEmployeeBonsSchema(db=pool){
 const [cols]=await db.query("SHOW COLUMNS FROM employees LIKE 'acces_bons_employes'");
 if(!cols.length)try{await db.query('ALTER TABLE employees ADD COLUMN acces_bons_employes TINYINT(1) NOT NULL DEFAULT 0');}catch(e){if(e.code!=='ER_DUP_FIELDNAME')throw e;}
}
export function employeeBonInput(body,user){
 const id=Number(body?.employe_id),amount=Number(body?.montant);
 if(!Number.isSafeInteger(id)||id<=0||!['string','number'].includes(typeof body?.montant)||body?.montant==null||String(body.montant).trim()===''||!Number.isFinite(amount)||amount<=0||amount>=1e8)throw Object.assign(new Error('Employé et montant positif requis.'),{statusCode:400});
 const note=body.note==null?'':String(body.note).trim();
 if(note.length>1000)throw Object.assign(new Error('La note est limitée à 1000 caractères.'),{statusCode:400});
 let createdAt=null;
 if(body.date_bon!=null){
  const date=body.date_bon;
  const parsed=typeof date==='string'&&/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)?new Date(date+'T00:00:00Z'):null;
  if(!parsed||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)throw Object.assign(new Error('Date du bon invalide.'),{statusCode:400});
  createdAt=date+' 00:00:00';
 }
 return {id,amount,note:note||null,status:user.role==='PDG'?'Validé':'En attente',createdAt};
}
