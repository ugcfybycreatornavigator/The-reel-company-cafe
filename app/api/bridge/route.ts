import { createClerkClient } from "@clerk/backend";
import { seal,unseal,normalizeEmail,validCode,assertLinkedIdentity,assertInviteIdentity,assertSession,assertOwnerEmail } from "../../../lib/clerk-link.mjs";
export const dynamic = "force-dynamic";
const headers={"Cache-Control":"no-store","Content-Type":"application/json"};
async function getEnv():Promise<Record<string,string>>{
 const base=(typeof process!=="undefined"&&process.env?process.env:{}) as Record<string,string>;
 try{
  const mod=["cloudflare","workers"].join(":");
  const cf=await import(/* @vite-ignore */ /* webpackIgnore: true */ mod);
  return {...base,...(cf?.env||{})};
 }catch{return base}
}
const reply=(obj:Record<string,unknown>,status=200)=>Response.json(obj,{status,headers});
const sheetsConfigured=(x:Record<string,string>)=>!!(x.CAFE_APPS_SCRIPT_URL&&x.CAFE_BRIDGE_SECRET);
const clerkConfigured=(x:Record<string,string>)=>!!(x.CLERK_PUBLISHABLE_KEY&&x.CLERK_SECRET_KEY&&/^[0-9a-f]{64}$/i.test(x.CAFE_CLERK_LINK_KEY||"")&&x.CAFE_OWNER_EMAIL);
const actions=new Set(["rebuildLedger","view","logout","invite","createOrder","createBatch","payment","settleEmployee","status","stock","menu","settings"]);
const clerkLinkKey="cafeCounterLinkV1", clerkInviteKey="cafeCounterInviteV1";
function apiError(message:string,status=400){return reply({ok:false,error:message},status)}
async function sheets(x:Record<string,string>,payload:Record<string,unknown>){
 const url=new URL(x.CAFE_APPS_SCRIPT_URL);if(url.protocol!=="https:"||url.hostname!=="script.google.com"||!url.pathname.endsWith("/exec"))throw Error("Invalid backend configuration");
 const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,bridgeSecret:x.CAFE_BRIDGE_SECRET}),redirect:"follow",signal:AbortSignal.timeout(25000)});
 if(!res.ok)throw Error("Google Sheets service unavailable");return await res.json() as {ok:boolean;error?:string;token?:string;code?:string;data?:{user?:{id:string;role:string};[key:string]:unknown};[key:string]:unknown};
}
export async function GET(){const x=await getEnv(),clerk=clerkConfigured(x);return reply({configured:sheetsConfigured(x),clerkConfigured:clerk,...(clerk?{clerkPublishableKey:x.CLERK_PUBLISHABLE_KEY}:{})})}
export async function POST(req:Request){
 const x=await getEnv();if(!sheetsConfigured(x))return apiError("Google Sheets backend is not connected.",503);
 const origin=new URL(req.url).origin;if(req.headers.get("origin")!==origin)return apiError("Invalid origin",403);
 try{
  const body=await req.text();if(body.length>80000)return apiError("Request too large",413);const input=JSON.parse(body);if(!input||typeof input!=="object"||typeof input.action!=="string")return apiError("Invalid request");
  // Bootstrap installations without Clerk retain code login. Configured deployments require Clerk on all actions.
  if(!clerkConfigured(x)){if(x.CLERK_SECRET_KEY||x.CLERK_PUBLISHABLE_KEY||x.CAFE_CLERK_LINK_KEY)return apiError("Clerk configuration is incomplete.",503);if(input.action!=="login"&&!actions.has(input.action))return apiError("Unknown operation");const result=await sheets(x,{action:input.action,code:input.code,token:input.token,args:input.args});return reply(result,result.ok?200:400)}
  if(!req.headers.get("authorization")?.startsWith("Bearer "))return apiError("Sign in with Clerk first.",401);
  const clerk=createClerkClient({secretKey:x.CLERK_SECRET_KEY,publishableKey:x.CLERK_PUBLISHABLE_KEY});
  const auth=await clerk.authenticateRequest(req,{authorizedParties:[origin],acceptsToken:"session_token"});
  if(!auth.isAuthenticated)return apiError("Clerk session is invalid or expired. Sign in again.",401);
  const sub=auth.toAuth().userId;if(!sub)return apiError("Sign in with Clerk first.",401);
  const getIdentity=async()=>{const u=await clerk.users.getUser(sub);const primary=u.emailAddresses.find(a=>a.id===u.primaryEmailAddressId);if(!primary||primary.verification?.status!=="verified")throw Error("Verify your primary email address in Clerk first.");return {u,email:normalizeEmail(primary.emailAddress)}};
  if(input.action==="clerkLogin"||input.action==="clerkLink"){
   const {u,email}=await getIdentity();let code:string;const existing=u.privateMetadata[clerkLinkKey];const invitation=u.publicMetadata[clerkInviteKey];
   if(existing){if(input.action==="clerkLink")return apiError("This Clerk account is already linked. Sign in again.");const link=await unseal(x.CAFE_CLERK_LINK_KEY,"link",existing);code=assertLinkedIdentity(link,sub,email)}
   else if(invitation){const invite=await unseal(x.CAFE_CLERK_LINK_KEY,"invite",invitation);code=assertInviteIdentity(invite,email)}
   else if(input.action==="clerkLink"&&validCode(input.code))code=input.code;
   else return reply({ok:true,linkRequired:true,email});
   const result=await sheets(x,{action:"login",code});if(!result.ok||!result.token||!result.data?.user)return apiError(result.error||"Unable to link café account.",403);
   const role=result.data.user.role;try{assertOwnerEmail(role,email,x.CAFE_OWNER_EMAIL);if(!existing){const linked=await seal(x.CAFE_CLERK_LINK_KEY,"link",{sub,email,code});await clerk.users.updateUserMetadata(sub,{privateMetadata:{[clerkLinkKey]:linked},publicMetadata:{[clerkInviteKey]:null}})}}catch(err){await sheets(x,{action:"logout",token:result.token}).catch(()=>{});throw err}
   const token=await seal(x.CAFE_CLERK_LINK_KEY,"session",{sub,token:result.token,role,exp:Date.now()+12*60*60*1000});return reply({ok:true,token,data:result.data});
  }
  if(!actions.has(input.action))return apiError("Unknown operation",403);
  const session=assertSession(await unseal(x.CAFE_CLERK_LINK_KEY,"session",input.token),sub);
  if(session.role==="owner"&&input.action!=="logout"){const {email}=await getIdentity();assertOwnerEmail(session.role,email,x.CAFE_OWNER_EMAIL)}
  if(input.action==="invite"){
   const args=input.args||{},email=normalizeEmail(args.email);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return apiError("Enter a valid invitation email.");
   if(!((session.role==="owner"&&["worker","user"].includes(args.role))||(session.role==="worker"&&args.role==="user")))return apiError("Not authorized to invite this role.",403);
   // Existing Clerk users can be linked only if the primary email is verified and not linked yet.
   const found=await clerk.users.getUserList({emailAddress:[email],limit:10});const target=found.data.find(u=>u.emailAddresses.some(a=>a.id===u.primaryEmailAddressId&&a.verification?.status==="verified"&&normalizeEmail(a.emailAddress)===email));
   if(target?.privateMetadata[clerkLinkKey])return apiError("This email already has a café account.");
   const result=await sheets(x,{action:"invite",token:session.token,args:{name:args.name,role:args.role,requestId:args.requestId}});if(!result.ok||!result.code)return reply(result,result.ok?200:400);
   const code=result.code;try{
    if(target){await clerk.users.updateUserMetadata(target.id,{privateMetadata:{[clerkLinkKey]:await seal(x.CAFE_CLERK_LINK_KEY,"link",{sub:target.id,email,code})}});return reply({ok:true,data:result.data,invitation:{email,status:"linked"}})}
    const sealed=await seal(x.CAFE_CLERK_LINK_KEY,"invite",{email,code,exp:Date.now()+30*86400000});await clerk.invitations.createInvitation({emailAddress:email,redirectUrl:origin+"/",expiresInDays:30,publicMetadata:{[clerkInviteKey]:sealed}});return reply({ok:true,data:result.data,invitation:{email,status:"sent"}});
   }catch{return reply({ok:true,data:result.data,code,invitation:{email,status:"manual",message:"The café account was created, but Clerk could not deliver the email invitation. Share this code securely with the intended recipient."}})}
  }
  const result=await sheets(x,{action:input.action,token:session.token,args:input.args});return reply(result,result.ok?200:400);
 }catch(error){const msg=error instanceof Error?error.message:"";const safe=/^(Invalid authentication credential|Café session expired|Account link does not match|Invitation expired|Only the configured owner|Verify your primary email)/.test(msg);return apiError(safe?msg:"Authentication or Google Sheets service unavailable. Please retry.",safe?403:503)}
}
