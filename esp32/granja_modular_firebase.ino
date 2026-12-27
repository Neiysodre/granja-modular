/*
 * GRANJA MODULAR — Firmware Firebase para ESP32-WROOM
 * Plataforma: Arduino-ESP32 3.x
 * Biblioteca adicional: ArduinoJson 7.x (Gerenciador de Bibliotecas da Arduino IDE)
 *
 * Segurança:
 * - HTTPS com validação de certificado (nunca setInsecure()).
 * - Firebase Authentication REST (email/senha de dispositivo).
 * - ID Token renovado a cada 45 min e renovado imediatamente após HTTP 401.
 * - O dispositivo lê active/mode/enabledMetrics do Firestore; a configuração
 *   do Super Admin pode desativar a placa ou mudar TESTE/SENSOR sem regravação.
 *
 * Escritas de telemetria:
 * - Um único POST Firestore :commit por ciclo (latest + histórico + heartbeat).
 * - sensor_latest: intervalo de 2 min para cada métrica habilitada.
 * - sensor_history: uma gravação por métrica a cada janela de 5 min, com ID
 *   determinístico metricKey_epochBucket e estado do último bucket salvo em NVS.
 * - Heartbeat: um update por ciclo com exatamente lastSeenAt, rssi, acOk,
 *   batteryPct e fwVersion.
 *
 * Estimativa com 6 métricas e uma placa:
 *   latest: 6 x 720 = 4.320 gravações/dia
 *   history: 6 x 288 = 1.728 gravações/dia
 *   heartbeat: 720 gravações/dia
 *   total: 6.768 gravações/dia (~33,8% de uma cota de 20.000 gravações/dia).
 *
 * Aumente para 5 min (FORCE_FIVE_MIN_INTERVAL=1) ao habilitar 12 métricas
 * ou usar 2 ou mais ESP32 na mesma granja. Revise sempre a cota atual do plano.
 *
 * TLS:
 * Arduino-ESP32 3.3.x não possui HTTPClient::useBuiltinCACertBundle().
 * Nesse core, o código usa raízes GTS R1/R4 fixadas abaixo via http.begin(url, PEM).
 * Este fallback com duas raízes NÃO é um trust store completo e é limitado.
 * O Google Trust Services alerta que as cadeias/CA emissoras podem mudar e
 * recomenda não fixar raízes; mantenha o bundle atualizado pelo menos semestralmente.
 * Planeje trocar o fallback por um bundle gerenciado antes de produção.
 * No core 4.x, usa http.useBuiltinCACertBundle() quando disponível.
 * Nunca desative TLS com setInsecure().
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <time.h>
#include <math.h>
#include "secrets.h"

#if __has_include(<esp_arduino_version.h>)
  #include <esp_arduino_version.h>
#endif

#ifndef ESP_ARDUINO_VERSION_MAJOR
  #define ESP_ARDUINO_VERSION_MAJOR 3
#endif

static const char GOOGLE_TRUST_ROOTS[] PROGMEM = R"PEM(
-----BEGIN CERTIFICATE-----
MIIFVzCCAz+gAwIBAgINAgPlk28xsBNJiGuiFzANBgkqhkiG9w0BAQwFADBHMQsw
CQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEU
MBIGA1UEAxMLR1RTIFJvb3QgUjEwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAw
MDAwWjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZp
Y2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjEwggIiMA0GCSqGSIb3DQEBAQUA
A4ICDwAwggIKAoICAQC2EQKLHuOhd5s73L+UPreVp0A8of2C+X0yBoJx9vaMf/vo
27xqLpeXo4xL+Sv2sfnOhB2x+cWX3u+58qPpvBKJXqeqUqv4IyfLpLGcY9vXmX7w
Cl7raKb0xlpHDU0QM+NOsROjyBhsS+z8CZDfnWQpJSMHobTSPS5g4M/SCYe7zUjw
TcLCeoiKu7rPWRnWr4+wB7CeMfGCwcDfLqZtbBkOtdh+JhpFAz2weaSUKK0Pfybl
qAj+lug8aJRT7oM6iCsVlgmy4HqMLnXWnOunVmSPlk9orj2XwoSPwLxAwAtcvfaH
szVsrBhQf4TgTM2S0yDpM7xSma8ytSmzJSq0SPly4cpk9+aCEI3oncKKiPo4Zor8
Y/kB+Xj9e1x3+naH+uzfsQ55lVe0vSbv1gHR6xYKu44LtcXFilWr06zqkUspzBmk
MiVOKvFlRNACzqrOSbTqn3yDsEB750Orp2yjj32JgfpMpf/VjsPOS+C12LOORc92
wO1AK/1TD7Cn1TsNsYqiA94xrcx36m97PtbfkSIS5r762DL8EGMUUXLeXdYWk70p
aDPvOmbsB4om3xPXV2V4J95eSRQAogB/mqghtqmxlbCluQ0WEdrHbEg8QOB+DVrN
VjzRlwW5y0vtOUucxD/SVRNuJLDWcfr0wbrM7Rv1/oFB2ACYPTrIrnqYNxgFlQID
AQABo0IwQDAOBgNVHQ8BAf8EBAMCAYYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4E
FgQU5K8rJnEaK0gnhS9SZizv8IkTcT4wDQYJKoZIhvcNAQEMBQADggIBAJ+qQibb
C5u+/x6Wki4+omVKapi6Ist9wTrYggoGxval3sBOh2Z5ofmmWJyq+bXmYOfg6LEe
QkEzCzc9zolwFcq1JKjPa7XSQCGYzyI0zzvFIoTgxQ6KfF2I5DUkzps+GlQebtuy
h6f88/qBVRRiClmpIgUxPoLW7ttXNLwzldMXG+gnoot7TiYaelpkttGsN/H9oPM4
7HLwEXWdyzRSjeZ2axfG34arJ45JK3VmgRAhpuo+9K4l/3wV3s6MJT/KYnAK9y8J
ZgfIPxz88NtFMN9iiMG1D53Dn0reWVlHxYciNuaCp+0KueIHoI17eko8cdLiA6Ef
MgfdG+RCzgwARWGAtQsgWSl4vflVy2PFPEz0tv/bal8xa5meLMFrUKTX5hgUvYU/
Z6tGn6D/Qqc6f1zLXbBwHSs09dR2CQzreExZBfMzQsNhFRAbd03OIozUhfJFfbdT
6u9AWpQKXCBfTkBdYiJ23//OYb2MI3jSNwLgjt7RETeJ9r/tSQdirpLsQBqvFAnZ
0E6yove+7u7Y/9waLd64NnHi/Hm3lCXRSHNboTXns5lndcEZOitHTtNCjv0xyBZm
2tIMPNuzjsmhDYAPexZ3FL//2wmUspO8IFgV6dtxQ/PeEMMA3KgqlbbC1j+Qa3bb
bP6MvPJwNQzcmRk13NfIRmPVNnGuV/u3gm3c
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIICCTCCAY6gAwIBAgINAgPlwGjvYxqccpBQUjAKBggqhkjOPQQDAzBHMQswCQYDVQQGEwJV
UzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEUMBIGA1UEAxMLR1RTIFJv
b3QgUjQwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAwMDAwWjBHMQswCQYDVQQGEwJVUzEi
MCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3Qg
UjQwdjAQBgcqhkjOPQIBBgUrgQQAIgNiAATzdHOnaItgrkO4NcWBMHtLSZ37wWHO5t5GvWvV
YRg1rkDdc/eJkTBa6zzuhXyiQHY7qca4R9gq55KRanPpsXI5nymfopjTX15YhmUPoYRlBtHc
i8nHc8iMai/lxKvRHYqjQjBAMA4GA1UdDwEB/wQEAwIBhjAPBgNVHRMBAf8EBTADAQH/MB0G
A1UdDgQWBBSATNbrdP9JNqPV2Py1PsVq8JQdjDAKBggqhkjOPQQDAwNpADBmAjEA6ED/g94D
9J+uHXqnLrmvT/aDHQ4thQEd0dlq7A/Cr8deVl5c1RxYIigL9zC2L7F8AjEA8GE8p/SgguMh
1YQdc4acLa/KNJvxn7kjNuK8YAOdgLOaVsjh4rsUecrNIdSUtUlD
-----END CERTIFICATE-----
)PEM";

static const char* AUTH_SIGNIN_URL =
  "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" FIREBASE_API_KEY;
static const char* AUTH_REFRESH_URL =
  "https://securetoken.googleapis.com/v1/token?key=" FIREBASE_API_KEY;

static const unsigned long CONFIG_REFRESH_MS = 10UL * 60UL * 1000UL;
static const unsigned long TOKEN_REFRESH_MS = 45UL * 60UL * 1000UL;
static const unsigned long AUTH_RETRY_MS = 30000UL;
static const unsigned long LATEST_INTERVAL_MS = 120UL * 1000UL;
static const unsigned long HISTORY_INTERVAL_SEC = 300UL;
static const unsigned long WIFI_RETRY_MS = 15000UL;
static const unsigned long NTP_RETRY_MS = 60000UL;
static const size_t MAX_ENABLED_METRICS = 12;

struct MetricSample {
  String key;
  String unit;
  double numberValue;
  bool boolValue;
  bool isBoolean;
  bool valid;
};

String idToken;
String refreshTokenValue;
String deviceMode = "";
String enabledMetrics[MAX_ENABLED_METRICS];
size_t enabledMetricCount = 0;

bool authReady = false;
bool deviceConfigLoaded = false;
bool deviceActive = false;
bool clockReady = false;
bool configAttempted = false;
bool wifiAttempted = false;
bool ntpRequested = false;
bool hasAttemptedTelemetry = false;

unsigned long tokenIssuedAtMs = 0;
unsigned long lastAuthAttemptMs = 0;
unsigned long lastConfigRefreshMs = 0;
unsigned long lastTelemetryAtMs = 0;
unsigned long lastWifiAttemptMs = 0;
unsigned long lastNtpAttemptMs = 0;

long lastHistoryBucket = -1;
Preferences preferences;

String firestoreBaseUrl() {
  return String("https://firestore.googleapis.com/v1/projects/")
    + FIREBASE_PROJECT_ID + "/databases/(default)/documents";
}

String urlEncode(const String& input) {
  String output;
  const char* hex = "0123456789ABCDEF";
  for (size_t i = 0; i < input.length(); ++i) {
    const uint8_t c = static_cast<uint8_t>(input[i]);
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
        || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.'
        || c == '~') {
      output += static_cast<char>(c);
    } else {
      output += '%';
      output += hex[(c >> 4) & 0x0F];
      output += hex[c & 0x0F];
    }
  }
  return output;
}

bool beginValidatedHttps(HTTPClient& http, const String& url) {
  http.setConnectTimeout(15000);
  http.setTimeout(20000);

#if ESP_ARDUINO_VERSION_MAJOR >= 4
  // Método disponível no HTTPClient de cores recentes (4.x).
  http.useBuiltinCACertBundle();
  return http.begin(url);
#else
  // Arduino-ESP32 3.x: begin(url, PEM) valida a cadeia com as CAs incluídas.
  return http.begin(url, GOOGLE_TRUST_ROOTS);
#endif
}

int performHttp(
  const String& method,
  const String& url,
  const String& body,
  String& responseBody,
  const String& bearer = "",
  const String& contentType = "application/json"
) {
  HTTPClient http;
  if (!beginValidatedHttps(http, url)) {
    Serial.println("[HTTPS] Falha ao iniciar cliente TLS validado.");
    return -1000;
  }

  http.addHeader("Accept", "application/json");
  if (contentType.length()) http.addHeader("Content-Type", contentType);
  if (bearer.length()) http.addHeader("Authorization", "Bearer " + bearer);

  int status = -1001;
  if (method == "GET") status = http.GET();
  else if (method == "POST") status = http.POST(body);
  else if (method == "PATCH") status = http.PATCH(body);
  else {
    Serial.println("[HTTP] Método não suportado.");
    http.end();
    return -1002;
  }

  if (status > 0) responseBody = http.getString();
  else responseBody = http.errorToString(status);
  http.end();
  return status;
}

bool parseJson(const String& input, JsonDocument& document) {
  const DeserializationError error = deserializeJson(document, input);
  if (error) {
    Serial.printf("[JSON] Erro de leitura: %s\n", error.c_str());
    return false;
  }
  return true;
}

bool signInWithPassword() {
  lastAuthAttemptMs = millis();
  JsonDocument request;
  request["email"] = DEVICE_EMAIL;
  request["password"] = DEVICE_PASSWORD;
  request["returnSecureToken"] = true;

  String body;
  serializeJson(request, body);

  String response;
  const int status = performHttp("POST", AUTH_SIGNIN_URL, body, response);
  if (status != 200) {
    Serial.printf("[AUTH] Login Firebase falhou: HTTP %d\n", status);
    Serial.println(response);
    authReady = false;
    return false;
  }

  JsonDocument parsed;
  if (!parseJson(response, parsed)) return false;

  const String receivedUid = parsed["localId"] | "";
  if (receivedUid != DEVICE_UID) {
    Serial.println("[AUTH] ERRO: localId não corresponde a DEVICE_UID. Verifique secrets.h.");
    authReady = false;
    return false;
  }

  idToken = parsed["idToken"] | "";
  refreshTokenValue = parsed["refreshToken"] | "";
  if (idToken.isEmpty() || refreshTokenValue.isEmpty()) {
    Serial.println("[AUTH] Resposta do Firebase sem tokens.");
    authReady = false;
    return false;
  }

  tokenIssuedAtMs = millis();
  authReady = true;
  Serial.println("[AUTH] Dispositivo autenticado no Firebase.");
  return true;
}

bool refreshFirebaseToken() {
  if (refreshTokenValue.isEmpty()) return signInWithPassword();

  String body = "grant_type=refresh_token&refresh_token=" + urlEncode(refreshTokenValue);
  String response;
  const int status = performHttp(
    "POST", AUTH_REFRESH_URL, body, response, "", "application/x-www-form-urlencoded"
  );

  if (status != 200) {
    Serial.printf("[AUTH] Renovação do ID Token falhou: HTTP %d. Tentando novo login.\n", status);
    authReady = false;
    refreshTokenValue = "";
    return signInWithPassword();
  }

  JsonDocument parsed;
  if (!parseJson(response, parsed)) {
    authReady = false;
    return false;
  }

  idToken = parsed["id_token"] | "";
  refreshTokenValue = parsed["refresh_token"] | refreshTokenValue;
  const String receivedUid = parsed["user_id"] | DEVICE_UID;
  if (receivedUid != DEVICE_UID || idToken.isEmpty()) {
    Serial.println("[AUTH] Renovação retornou UID/token inválido.");
    authReady = false;
    return false;
  }

  tokenIssuedAtMs = millis();
  authReady = true;
  Serial.println("[AUTH] ID Token renovado.");
  return true;
}

bool ensureAuthentication(bool forceRefresh = false) {
  if (!authReady || idToken.isEmpty()) {
    if (lastAuthAttemptMs != 0 && millis() - lastAuthAttemptMs < AUTH_RETRY_MS) {
      return false;
    }
    return signInWithPassword();
  }

  if (forceRefresh || millis() - tokenIssuedAtMs >= TOKEN_REFRESH_MS) {
    return refreshFirebaseToken();
  }
  return true;
}

int firestoreRequest(
  const String& method,
  const String& path,
  const String& body,
  String& responseBody
) {
  if (WiFi.status() != WL_CONNECTED) return -1003;
  if (!ensureAuthentication(false)) return -1004;

  const String url = firestoreBaseUrl() + path;
  int status = performHttp(method, url, body, responseBody, idToken);

  if (status == 401) {
    Serial.println("[AUTH] Firestore respondeu 401; renovando token e repetindo uma vez.");
    if (!ensureAuthentication(true)) return status;
    status = performHttp(method, url, body, responseBody, idToken);
  }
  return status;
}

bool connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return true;
  const unsigned long now = millis();
  if (wifiAttempted && now - lastWifiAttemptMs < WIFI_RETRY_MS) return false;
  wifiAttempted = true;
  lastWifiAttemptMs = now;

  Serial.printf("[Wi-Fi] Conectando a %s\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  return false;
}

bool synchronizeClock() {
  const time_t now = time(nullptr);
  if (now > 1700000000) {
    clockReady = true;
    return true;
  }

  if (ntpRequested && millis() - lastNtpAttemptMs < NTP_RETRY_MS) return false;
  ntpRequested = true;
  lastNtpAttemptMs = millis();
  Serial.println("[NTP] Sincronizando horário UTC...");
  configTime(0, 0, "pool.ntp.org", "time.google.com");

  const unsigned long startedAt = millis();
  while (time(nullptr) <= 1700000000 && millis() - startedAt < 12000UL) {
    delay(200);
  }

  clockReady = time(nullptr) > 1700000000;
  if (clockReady) Serial.println("[NTP] Relógio UTC sincronizado.");
  else Serial.println("[NTP] Sem horário válido; HTTPS/telemetria aguardam nova tentativa.");
  return clockReady;
}

String isoUtcNow() {
  const time_t now = time(nullptr);
  struct tm utc;
  gmtime_r(&now, &utc);
  char buffer[25];
  strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &utc);
  return String(buffer);
}

String firestoreString(JsonVariantConst fields, const char* key, const String& fallback = "") {
  const char* value = fields[key]["stringValue"] | nullptr;
  return value ? String(value) : fallback;
}

bool firestoreBool(JsonVariantConst fields, const char* key, bool fallback = false) {
  return fields[key]["booleanValue"] | fallback;
}

bool refreshDeviceConfiguration() {
  configAttempted = true;
  lastConfigRefreshMs = millis();
  if (!ensureAuthentication(false)) return false;

  String response;
  const String path = "/devices/" + urlEncode(DEVICE_UID);
  const int status = firestoreRequest("GET", path, "", response);

  if (status != 200) {
    Serial.printf("[CONFIG] Não foi possível ler devices/%s: HTTP %d\n", DEVICE_UID, status);
    Serial.println(response);
    deviceConfigLoaded = false;
    return false;
  }

  JsonDocument parsed;
  if (!parseJson(response, parsed)) return false;
  JsonVariantConst fields = parsed["fields"];

  const bool active = firestoreBool(fields, "active", false);
  const String remoteFarmId = firestoreString(fields, "farmId");
  const String remoteMode = firestoreString(fields, "mode");

  if (remoteFarmId != FARM_ID) {
    Serial.println("[CONFIG] ERRO: farmId do dispositivo diverge do FARM_ID em secrets.h.");
    deviceConfigLoaded = false;
    deviceActive = false;
    return false;
  }

  if (remoteMode != "test" && remoteMode != "sensor") {
    Serial.println("[CONFIG] Modo remoto inválido. Esperado test ou sensor.");
    deviceConfigLoaded = false;
    deviceActive = false;
    return false;
  }

  enabledMetricCount = 0;
  JsonArrayConst values = fields["enabledMetrics"]["arrayValue"]["values"].as<JsonArrayConst>();
  for (JsonVariantConst value : values) {
    const String metric = value["stringValue"] | "";
    if (metric.isEmpty() || enabledMetricCount >= MAX_ENABLED_METRICS) continue;
    bool known = false;
    for (size_t i = 0; i < enabledMetricCount; ++i) {
      if (enabledMetrics[i] == metric) known = true;
    }
    if (!known) enabledMetrics[enabledMetricCount++] = metric;
  }

  deviceMode = remoteMode;
  deviceActive = active;
  deviceConfigLoaded = true;
  lastConfigRefreshMs = millis();

  Serial.printf("[CONFIG] active=%s | mode=%s | métricas=%u\n",
    deviceActive ? "true" : "false", deviceMode.c_str(),
    static_cast<unsigned>(enabledMetricCount));

  if (!deviceActive) {
    Serial.println("[CONFIG] Dispositivo desativado pelo Super Admin. Telemetria bloqueada.");
  }
  return true;
}

bool isMetricEnabled(const String& key) {
  for (size_t i = 0; i < enabledMetricCount; ++i) {
    if (enabledMetrics[i] == key) return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// Sensores físicos — substituir o corpo destas funções ao instalar os sensores.
// Nenhum valor sintético é produzido no modo SENSOR.
// -----------------------------------------------------------------------------
float readChamberTemperatureC() { return NAN; } // DHT22/SHT31
float readChamberHumidityPct() { return NAN; }   // DHT22/SHT31
float readPressureHpa() { return NAN; }          // BME280
float readWaterLevelPct() { return NAN; }        // HC-SR04 ou boia
float readBottomTemperatureC() { return NAN; }   // Sonda impermeável
float readWaterTemperatureC() { return NAN; }    // Sonda impermeável
float readAmmoniaPpm() { return NAN; }           // Sensor NH3 apropriado
float readCo2Ppm() { return NAN; }               // Sensor NDIR
float readBeddingHumidityPct() { return NAN; }   // Sensor de umidade de cama
float readWaterFlowLitersHour() { return NAN; }  // Sensor de vazão
float readBatteryPercentage() { return NAN; }    // Divisor/monitor de bateria
bool readAcOkSensor(bool &value) { (void)value; return false; } // true quando sensor AC físico estiver implementado

bool validateNumericMetric(const String& key, double value) {
  if (!isfinite(value)) return false;
  if (key == "temperature_c" || key == "temp_fundo_c" || key == "temp_agua_c") {
    return value >= -10.0 && value <= 100.0 && value != -127.0;
  }
  if (key == "humidity_pct" || key == "water_level_pct"
      || key == "battery_pct" || key == "umid_cama_pct") {
    return value >= 0.0 && value <= 100.0;
  }
  if (key == "pressure_hpa") return value >= 300.0 && value <= 1200.0;
  if (key == "amonia_ppm") return value >= 0.0 && value <= 100.0;
  if (key == "co2_ppm") return value >= 0.0 && value <= 10000.0;
  if (key == "vazao_lh") return value >= 0.0 && value <= 5000.0;
  return false;
}

String metricUnit(const String& key) {
  if (key.endsWith("_c")) return "°C";
  if (key.endsWith("_pct")) return "%";
  if (key == "pressure_hpa") return "hPa";
  if (key == "amonia_ppm" || key == "co2_ppm") return "ppm";
  if (key == "vazao_lh") return "L/h";
  if (key == "ac_ok") return "bool";
  return "";
}

bool readMetric(const String& key, MetricSample& sample) {
  sample.key = key;
  sample.unit = metricUnit(key);
  sample.valid = false;
  sample.isBoolean = false;
  sample.numberValue = NAN;
  sample.boolValue = false;

  if (key == "ac_ok") {
    sample.isBoolean = true;
    if (deviceMode == "test") {
      sample.boolValue = true;
      sample.valid = true;
      return true;
    }
    if (!readAcOkSensor(sample.boolValue)) {
      Serial.println("[SENSOR] ac_ok descartado: detector AC físico ainda não implementado.");
      return false;
    }
    sample.valid = true;
    return true;
  }

  double value = NAN;
  const float phase = millis() / 60000.0f;

  if (deviceMode == "test") {
    if (key == "temperature_c") value = 26.0 + 1.8 * sin(phase / 4.0);
    else if (key == "humidity_pct") value = 66.0 + 6.0 * cos(phase / 5.0);
    else if (key == "pressure_hpa") value = 1012.0 + 2.0 * sin(phase / 8.0);
    else if (key == "water_level_pct") value = 72.0 + 8.0 * cos(phase / 7.0);
    else if (key == "battery_pct") value = 100.0;
    else if (key == "temp_fundo_c") value = 27.0 + 1.1 * sin(phase / 6.0);
    else if (key == "temp_agua_c") value = 24.0 + 0.8 * cos(phase / 6.0);
    else if (key == "amonia_ppm") value = 5.0 + 1.5 * fabs(sin(phase / 12.0));
    else if (key == "co2_ppm") value = 750.0 + 120.0 * sin(phase / 9.0);
    else if (key == "umid_cama_pct") value = 35.0 + 4.0 * cos(phase / 11.0);
    else if (key == "vazao_lh") value = 15.0 + 2.5 * sin(phase / 3.0);
  } else {
    if (key == "temperature_c") value = readChamberTemperatureC();
    else if (key == "humidity_pct") value = readChamberHumidityPct();
    else if (key == "pressure_hpa") value = readPressureHpa();
    else if (key == "water_level_pct") value = readWaterLevelPct();
    else if (key == "battery_pct") value = readBatteryPercentage();
    else if (key == "temp_fundo_c") value = readBottomTemperatureC();
    else if (key == "temp_agua_c") value = readWaterTemperatureC();
    else if (key == "amonia_ppm") value = readAmmoniaPpm();
    else if (key == "co2_ppm") value = readCo2Ppm();
    else if (key == "umid_cama_pct") value = readBeddingHumidityPct();
    else if (key == "vazao_lh") value = readWaterFlowLitersHour();
  }

  sample.numberValue = value;
  sample.valid = validateNumericMetric(key, value);
  if (!sample.valid) {
    Serial.printf("[SENSOR] Leitura descartada: %s = %.3f (NaN ou fora da faixa).\n",
      key.c_str(), value);
  }
  return sample.valid;
}

void writeStringField(JsonObject fields, const char* name, const String& value) {
  fields[name]["stringValue"] = value;
}

void writeDoubleField(JsonObject fields, const char* name, double value) {
  fields[name]["doubleValue"] = value;
}

void writeIntegerField(JsonObject fields, const char* name, int value) {
  fields[name]["integerValue"] = value;
}

void writeBooleanField(JsonObject fields, const char* name, bool value) {
  fields[name]["booleanValue"] = value;
}

void writeTimestampField(JsonObject fields, const char* name, const String& value) {
  fields[name]["timestampValue"] = value;
}

String farmDocumentName(const String& collectionName, const String& documentId) {
  return "projects/" + String(FIREBASE_PROJECT_ID)
    + "/databases/(default)/documents/farms/" + String(FARM_ID)
    + "/" + collectionName + "/" + documentId;
}

void addSensorWrite(
  JsonArray writes,
  const MetricSample& sample,
  const String& createdAt,
  bool history,
  long historyBucket
) {
  String documentId = sample.key;
  if (history) {
    // Prefixo UID evita colisões na mesma janela de histórico.
    documentId = String(DEVICE_UID) + "_" + sample.key + "_" + String(historyBucket);
  }

  JsonObject write = writes.add<JsonObject>();
  JsonObject update = write["update"].to<JsonObject>();
  if (history) {
    update["name"] = farmDocumentName("sensor_history", documentId);
  } else {
    // Agrupa leituras pela métrica e mantém uma subcoleção por ESP32.
    // Isso permite validar o metricKey pela variável do caminho nas Rules.
    update["name"] = farmDocumentName("sensor_latest", sample.key)
      + "/devices/" + String(DEVICE_UID);
  }

  JsonObject fields = update["fields"].to<JsonObject>();
  writeStringField(fields, "farmId", FARM_ID);
  writeStringField(fields, "deviceUid", DEVICE_UID);
  writeStringField(fields, "metricKey", sample.key);
  writeStringField(fields, "unit", sample.unit);
  writeStringField(fields, "mode", deviceMode);
  writeTimestampField(fields, "createdAt", createdAt);

  if (sample.isBoolean) writeBooleanField(fields, "value", sample.boolValue);
  else writeDoubleField(fields, "value", sample.numberValue);

  if (history) {
    // Criação condicional: gravação histórica é imutável nas Security Rules.
    write["currentDocument"]["exists"] = false;
  }
}

void addHeartbeatWrite(JsonArray writes, bool acOk, double batteryPct) {
  JsonObject write = writes.add<JsonObject>();
  JsonObject update = write["update"].to<JsonObject>();
  update["name"] = "projects/" + String(FIREBASE_PROJECT_ID)
    + "/databases/(default)/documents/devices/" + String(DEVICE_UID);

  JsonObject fields = update["fields"].to<JsonObject>();
  writeTimestampField(fields, "lastSeenAt", isoUtcNow());
  writeIntegerField(fields, "rssi", WiFi.RSSI());
  writeBooleanField(fields, "acOk", acOk);
  writeDoubleField(fields, "batteryPct", batteryPct);
  writeStringField(fields, "fwVersion", FIRMWARE_VERSION);

  JsonArray mask = write["updateMask"]["fieldPaths"].to<JsonArray>();
  mask.add("lastSeenAt");
  mask.add("rssi");
  mask.add("acOk");
  mask.add("batteryPct");
  mask.add("fwVersion");
}

bool sendTelemetryCommit(bool includeHistory) {
  if (!deviceConfigLoaded || !deviceActive || WiFi.status() != WL_CONNECTED) return false;
  if (!synchronizeClock()) return false;

  const time_t epoch = time(nullptr);
  const long historyBucket = static_cast<long>(epoch / HISTORY_INTERVAL_SEC);
  const String timestamp = isoUtcNow();

  MetricSample samples[MAX_ENABLED_METRICS];
  size_t sampleCount = 0;
  bool acOk = deviceMode == "test";
  // -1 significa "não medido/não conectado"; 0 é uma bateria realmente vazia.
  double batteryPct = deviceMode == "test" ? 100.0 : -1.0;

  for (size_t i = 0; i < enabledMetricCount; ++i) {
    MetricSample sample;
    if (!readMetric(enabledMetrics[i], sample)) continue;
    if (sample.key == "ac_ok" && sample.isBoolean) acOk = sample.boolValue;
    if (sample.key == "battery_pct" && !sample.isBoolean) batteryPct = sample.numberValue;
    samples[sampleCount++] = sample;
  }

  if (deviceMode == "sensor" && !isfinite(readBatteryPercentage())) {
    // -1 sinaliza dado não disponível; não confundir com bateria descarregada.
    batteryPct = -1.0;
  }

  JsonDocument request;
  JsonArray writes = request["writes"].to<JsonArray>();

  for (size_t i = 0; i < sampleCount; ++i) {
    addSensorWrite(writes, samples[i], timestamp, false, historyBucket);
    if (includeHistory) {
      addSensorWrite(writes, samples[i], timestamp, true, historyBucket);
    }
  }

  addHeartbeatWrite(writes, acOk, batteryPct);

  String body;
  serializeJson(request, body);

  String response;
  const int status = firestoreRequest("POST", ":commit", body, response);
  if (status != 200) {
    Serial.printf("[TELEMETRIA] Commit Firestore falhou: HTTP %d\n", status);
    Serial.println(response);
    return false;
  }

  if (includeHistory && sampleCount > 0) {
    lastHistoryBucket = historyBucket;
    preferences.putLong("historyBucket", lastHistoryBucket);
  }

  Serial.printf("[TELEMETRIA] Commit concluído: %u métricas, histórico=%s, HTTP %d\n",
    static_cast<unsigned>(sampleCount), includeHistory ? "sim" : "não", status);
  return true;
}

unsigned long telemetryIntervalMs() {
#if FORCE_FIVE_MIN_INTERVAL
  return 300000UL;
#else
  // A partir de 7 métricas a placa reduz automaticamente para 5 min.
  // Para 2+ placas, defina FORCE_FIVE_MIN_INTERVAL=1 em secrets.h.
  return enabledMetricCount > 6 ? 300000UL : LATEST_INTERVAL_MS;
#endif
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("==========================================");
  Serial.println(" GRANJA MODULAR — ESP32 Firebase Bridge ");
  Serial.println("==========================================");
  Serial.printf("Firmware: %s\n", FIRMWARE_VERSION);
  Serial.printf("Projeto Firebase: %s\n", FIREBASE_PROJECT_ID);
  Serial.printf("Device UID configurado: %s\n", DEVICE_UID);

  preferences.begin("granja-fw", false);
  lastHistoryBucket = preferences.getLong("historyBucket", -1);

  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);
  connectWiFi();
}

void loop() {
  connectWiFi();
  if (WiFi.status() != WL_CONNECTED) {
    delay(100);
    return;
  }

  if (!clockReady) synchronizeClock();
  if (!clockReady) {
    delay(250);
    return;
  }

  const bool configRetryDue = !configAttempted
    || (!deviceConfigLoaded && millis() - lastConfigRefreshMs >= 30000UL)
    || (deviceConfigLoaded && millis() - lastConfigRefreshMs >= CONFIG_REFRESH_MS);
  if (configRetryDue) refreshDeviceConfiguration();

  if (!deviceConfigLoaded || !deviceActive) {
    delay(250);
    return;
  }

  if (!ensureAuthentication(false)) {
    delay(500);
    return;
  }

  const unsigned long interval = telemetryIntervalMs();
  if (!hasAttemptedTelemetry || millis() - lastTelemetryAtMs >= interval) {
    lastTelemetryAtMs = millis();
    hasAttemptedTelemetry = true;
    const long currentBucket = static_cast<long>(time(nullptr) / HISTORY_INTERVAL_SEC);
    const bool historyDue = currentBucket > 0 && currentBucket != lastHistoryBucket;
    if (!sendTelemetryCommit(historyDue)) {
      Serial.println("[TELEMETRIA] Próxima tentativa ocorrerá no próximo ciclo agendado.");
    }
  }

  delay(100);
}
