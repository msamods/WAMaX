/**
 * AI TTS (Text → Voice)
 * Uses ttsmp3.com API
 * Returns a public MP3 URL
 */

const axios = require("axios");
const FormData = require("form-data");

const VOICES = Object.freeze([
  "nova",
  "alloy",
  "ash",
  "coral",
  "echo",
  "fable",
  "onyx",
  "sage",
  "shimmer",
]);

function getVoice(voice) {
  if (!voice) return "coral";
  const v = voice.toLowerCase();
  return VOICES.includes(v) ? v : "coral";
}

/**
 * Generate voice from text
 * @param {string} text
 * @param {string} voice
 * @param {string} speed
 */
async function aiTTS(text, voice = "coral", speed = "1.00") {
  if (!text) {
    return { error: "No text provided" };
  }

  const selectedVoice = getVoice(voice);

  const formData = new FormData();
  formData.append("msg", text);
  formData.append("lang", selectedVoice);
  formData.append("speed", speed);
  formData.append("source", "ttsmp3");

  try {
    const { data } = await axios.post(
      "https://ttsmp3.com/makemp3_ai.php",
      formData,
      { headers: formData.getHeaders(), timeout: 20000 }
    );

    if (data?.Error === "Usage Limit exceeded") {
      return {
        error: "TTS API usage limit exceeded",
        response: data,
      };
    }

    if (data?.Error === 0 && data?.URL) {
      return { url: data.URL };
    }

    return {
      error: "TTS generation failed",
      response: data,
    };
  } catch (error) {
    return {
      error: error.message || "TTS request failed",
    };
  }
}

module.exports = aiTTS;