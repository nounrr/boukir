import {api} from './apiSlice';
export const employeeBonsApi=api.injectEndpoints({endpoints:b=>({
 getEmployeeBonsAccess:b.query<{allowed:boolean},void>({query:()=>'/employee-bons/access',providesTags:['Auth','PagePermissions']}),
 getEmployeeBons:b.query<{employees:Array<{id:number;nom_complet:string;cin:string}>;data:Array<{id:number;employe_id:number;nom_complet:string;cin:string;montant:number;note:string|null;statut:string;created_at:string}>},string>({query:month=>({url:'/employee-bons',params:{month}}),providesTags:['Employee']}),
 createEmployeeBon:b.mutation<{id:number;statut:string},{employe_id:number;montant:number;note:string;date_bon?:string}>({query:body=>({url:'/employee-bons',method:'POST',body}),invalidatesTags:['Employee','Dashboard','Bon']})
})});
export const {useGetEmployeeBonsAccessQuery,useGetEmployeeBonsQuery,useCreateEmployeeBonMutation}=employeeBonsApi;
