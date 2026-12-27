// Exemplo de configuração pública do Firebase Web.
// Copie para firebase-config.js e preencha com os dados do projeto.
// A proteção dos dados é feita pelas Firestore Security Rules.
window.GRANJA_CLOUD_CONFIG = {
  firebase: {
    apiKey: "PREENCHER_COM_FIREBASE_WEB_API_KEY",
    authDomain: "SEU_PROJETO.firebaseapp.com",
    projectId: "SEU_PROJETO",
    storageBucket: "SEU_PROJETO.firebasestorage.app",
    messagingSenderId: "PREENCHER",
    appId: "PREENCHER"
  },
  workerUrl: "https://granja-modular-api.SEU_SUBDOMINIO.workers.dev",
  relayTransport: "firestore",
  emqx: {
    wssUrl: "",
    username: ""
  }
};
