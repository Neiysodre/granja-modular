#pragma once
// Copie para secrets.h e preencha LOCALMENTE. Nunca versione secrets.h.
// A senha do usuário técnico é uma credencial privada de Firebase Authentication.

#define WIFI_SSID "PREENCHA_COM_SSID_2G4"
#define WIFI_PASSWORD "PREENCHA_COM_SENHA_WIFI"

#define FIREBASE_API_KEY "PREENCHA_COM_FIREBASE_WEB_API_KEY"
#define FIREBASE_PROJECT_ID "SEU_PROJETO_FIREBASE"

// Crie um usuário dedicado no Firebase Authentication para cada ESP32.
// DEVICE_UID deve ser exatamente o UID mostrado no Firebase Authentication.
#define DEVICE_EMAIL "esp32-dispositivo@SEU_PROJETO.firebaseapp.com"
#define DEVICE_PASSWORD "PREENCHA_COM_SENHA_FORTE_DO_DISPOSITIVO"
#define DEVICE_UID "PREENCHA_COM_UID_DO_FIREBASE_AUTH"
#define FARM_ID "PREENCHA_COM_ID_DO_DOCUMENTO_DA_GRANJA"

#define FIRMWARE_VERSION "1.0.0"

// 0 = 2 min (padrão para uma placa com até 6 métricas).
// Use 1 para 5 min quando houver 12 métricas habilitadas ou 2+ ESP32
// na mesma granja, para preservar a cota gratuita de gravações do Firestore.
#define FORCE_FIVE_MIN_INTERVAL 0
