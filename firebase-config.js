// Configuração pública do Firebase Web - Granja Modular
// A proteção dos dados é feita pelas Firestore Security Rules.
window.GRANJA_CLOUD_CONFIG = {
  firebase: {
    apiKey: "AIzaSyBaVhLJLI5eZT2aslr7yNNN37XANwhJFyY",
    authDomain: "granja-modular.firebaseapp.com",
    projectId: "granja-modular",
    storageBucket: "granja-modular.firebasestorage.app",
    messagingSenderId: "186608737672",
    appId: "1:186608737672:web:a01376811c51277835ee3d"
  },
  workerUrl: "https://granja-modular-api.neidejesussodrefilho.workers.dev",
  relayTransport: "firestore",
  emqx: {
    wssUrl: "",
    username: ""
  }
};
