import express from 'express';
import pool from '../db/pool.js';
import {verifyToken} from '../middleware/auth.js';
import {canUseEmployeeBons,employeeBonInput} from '../utils/employeeBons.js';
const router=express.Router();router.use(verifyToken);
async function access(user){
 if(!user?.role||user.type_compte!=null)return false;
 const [[row]]=await pool.query('SELECT role,acces_bons_employes FROM employees WHERE id=? AND deleted_at IS NULL',[user.id]);
 if(row)user.role=row.role;
 return canUseEmployeeBons(row);
}
router.get('/access',async(req,res,next)=>{try{res.json({allowed:await access(req.user)});}catch(e){next(e);}});
router.use(async(req,res,next)=>{try{if(!await access(req.user))return res.status(403).json({message:'Accès aux bons employés non autorisé.'});next();}catch(e){next(e);}});
router.get('/',async(req,res,next)=>{try{
 const month=String(req.query.month||'');if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return res.status(400).json({message:'Mois invalide.'});
 const [employees]=await pool.query('SELECT id,nom_complet,cin FROM employees WHERE deleted_at IS NULL ORDER BY nom_complet,id');
 const [data]=await pool.query(`SELECT s.id,s.employe_id,s.montant,s.note,s.statut,s.created_at,e.nom_complet,e.cin
 FROM employe_salaire s JOIN employees e ON e.id=s.employe_id WHERE DATE_FORMAT(s.created_at,'%Y-%m')=? ORDER BY s.created_at DESC,s.id DESC LIMIT 500`,[month]);
 res.json({employees,data});
 }catch(e){next(e);}});
router.post('/',async(req,res,next)=>{let conn;try{
 const input=employeeBonInput(req.body,req.user);conn=await pool.getConnection();await conn.beginTransaction();
 const [[employee]]=await conn.query('SELECT id FROM employees WHERE id=? AND deleted_at IS NULL FOR UPDATE',[input.id]);
 if(!employee){await conn.rollback();return res.status(404).json({message:'Employé introuvable ou archivé.'});}
 const [result]=await conn.query('INSERT INTO employe_salaire (employe_id,montant,note,statut,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,COALESCE(?,NOW()),NOW())',[input.id,input.amount,input.note,input.status,req.user.id,req.user.id,input.createdAt]);
 await conn.commit();res.status(201).json({id:result.insertId,statut:input.status,message:'Bon employé enregistré dans le suivi des montants de l’employé.'});
 }catch(e){if(conn)await conn.rollback();if(e.statusCode)return res.status(e.statusCode).json({message:e.message});next(e);}finally{conn?.release();}});
export default router;
