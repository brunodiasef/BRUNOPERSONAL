/* =========================================================
   Login do personal (administrador) para as páginas Agenda e Férias.
   Usa a conta Google ADMIN_EMAIL. O banco só entrega e aceita dados
   com esse login (regras no servidor do Firebase).
   ========================================================= */
const FB_CONFIG = {
  apiKey: "AIzaSyC24id0ZK6glDg_1iKXzOW_ZQH83LQ3nns",
  authDomain: "bruno-personal-1fb4b.firebaseapp.com",
  databaseURL: "https://bruno-personal-1fb4b-default-rtdb.firebaseio.com",
  projectId: "bruno-personal-1fb4b",
  storageBucket: "bruno-personal-1fb4b.firebasestorage.app",
  messagingSenderId: "1096559421661",
  appId: "1:1096559421661:web:d2188912d8577ef5e81334"
};
const ADMIN_EMAIL = 'brunopersonalsgp@gmail.com';
if(!firebase.apps.length) firebase.initializeApp(FB_CONFIG);

function isAdminUser(u){ return !!u && (u.email||'').toLowerCase()===ADMIN_EMAIL && !!u.emailVerified; }

// Igual ao fetch, mas envia o login junto (necessário para o banco aceitar)
async function dbFetch(url, opts){
  const u = firebase.auth().currentUser;
  if(u){
    const t = await u.getIdToken();
    url += (url.includes('?') ? '&' : '?') + 'auth=' + encodeURIComponent(t);
  }
  return fetch(url, opts);
}

function sessionOk(){ return isAdminUser(firebase.auth().currentUser); }

// Na abertura da página: entra direto se já houver login salvo neste aparelho
function bootAdmin(onIn, onOut){
  firebase.auth().getRedirectResult().catch(()=>{});
  const off = firebase.auth().onAuthStateChanged(u=>{
    off();
    if(isAdminUser(u)) onIn();
    else { if(u) firebase.auth().signOut().catch(()=>{}); onOut(); }
  });
}

async function adminGoogleLogin(){
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ login_hint: ADMIN_EMAIL, prompt: 'select_account' });
  let cred;
  try{ cred = await firebase.auth().signInWithPopup(provider); }
  catch(e){
    if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment','auth/cancelled-popup-request'].includes(e.code)){
      await firebase.auth().signInWithRedirect(provider);
      return false;
    }
    throw e;
  }
  if(!isAdminUser(cred.user)){
    await firebase.auth().signOut();
    const err = new Error('conta-errada'); err.code = 'conta-errada'; err.email = cred.user.email; throw err;
  }
  return true;
}

function loginErrorText(e){
  if(!e) return 'Não foi possível entrar.';
  if(e.code==='conta-errada') return `A conta ${e.email||''} não é a do personal. Entre com ${ADMIN_EMAIL}.`;
  if(e.code==='auth/popup-closed-by-user') return '';
  if(e.code==='auth/network-request-failed') return 'Sem conexão. Tente de novo.';
  return 'Não foi possível entrar (' + (e.code||'erro') + ').';
}
