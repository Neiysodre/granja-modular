#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <math.h>
#include <time.h>
#include "secrets.h"

const char* FUNCTION_URL = "https://wzlihvajegjghotcxast.supabase.co/functions/v1/ingest-telemetry";
const char* READING_MODE = "test";
const unsigned long SEND_INTERVAL_MS = 60000UL;
static const char SUPABASE_ROOT_CA[] = R"PEM(-----BEGIN CERTIFICATE-----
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
-----END CERTIFICATE-----)PEM";

unsigned long lastSentAt = 0;
bool sentFirstReading = false;

bool connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return true;

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Conectando ao Wi-Fi");
  const unsigned long startedAt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startedAt < 20000UL) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Sem conexão Wi-Fi; nova tentativa em breve.");
    return false;
  }

  configTime(0, 0, "pool.ntp.org", "time.google.com");
  const unsigned long clockStartedAt = millis();
  while (time(nullptr) < 1700000000 && millis() - clockStartedAt < 15000UL) {
    delay(250);
  }
  return true;
}

String makeTestPayload() {
  const float phase = millis() / 60000.0f;
  const float temperatureC = 25.0f + 1.5f * sinf(phase / 3.0f);
  const float humidityPct = 64.0f + 7.0f * cosf(phase / 4.0f);
  const float pressureHpa = 1012.0f + 2.0f * sinf(phase / 5.0f);
  const float waterLevelPct = 72.0f + 8.0f * cosf(phase / 6.0f);

  return String("{\"mode\":\"test\",\"temperature_c\":") + String(temperatureC, 1) +
    ",\"humidity_pct\":" + String(humidityPct, 1) +
    ",\"pressure_hpa\":" + String(pressureHpa, 1) +
    ",\"water_level_pct\":" + String(waterLevelPct, 1) + "}";
}

void sendTelemetry() {
  if (!connectWiFi()) return;

  WiFiClientSecure secureClient;
  secureClient.setCACert(SUPABASE_ROOT_CA);
  HTTPClient http;
  if (!http.begin(secureClient, FUNCTION_URL)) {
    Serial.println("Não foi possível iniciar a conexão HTTPS.");
    return;
  }
  http.addHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
  http.addHeader("x-device-token", DEVICE_TOKEN);
  http.addHeader("Content-Type", "application/json");

  const String payload = makeTestPayload();
  const int status = http.POST(payload);
  Serial.printf("ESP32 modo TESTE — HTTP %d\n", status);
  if (status < 200 || status >= 300) {
    Serial.println(http.getString());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  Serial.println("Telemetria de teste: valores gerados no firmware, não medidos por sensores físicos.");
  connectWiFi();
}

void loop() {
  if (!sentFirstReading || millis() - lastSentAt >= SEND_INTERVAL_MS) {
    lastSentAt = millis();
    sentFirstReading = true;
    sendTelemetry();
  }
  delay(100);
}
