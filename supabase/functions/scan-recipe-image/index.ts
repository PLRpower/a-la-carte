import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

async function notifyDiscordError(stage: string, details: string, meta?: Record<string, unknown>) {
  const webhookUrl = Deno.env.get("DISCORD_WEBHOOK_URL");
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embeds: [{
          title: `Erreur scan-recipe-image (${stage})`,
          color: 0xe74c3c,
          description: details.slice(0, 1800),
          fields: meta
            ? Object.entries(meta).map(([name, value]) => ({ name, value: String(value).slice(0, 256), inline: true }))
            : [],
          timestamp: new Date().toISOString(),
        }],
      }),
    });
  } catch (e) {
    console.warn("Discord webhook failed:", e);
  }
}

// Retry helper function
async function fetchWithRetry(url: string, options: RequestInit, retries = 3, backoff = 1000) {
  let lastError: unknown;
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);

      // If server error or rate limit, retry
      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        const errorMsg = `Attempt ${i + 1} failed with status ${response.status}`;
        console.warn(`Retry ${i + 1}/${retries} failed:`, errorMsg);
        lastError = new Error(errorMsg);
      } else {
        return response;
      }
    } catch (err) {
      console.warn(`Retry ${i + 1}/${retries} failed:`, err);
      lastError = err;
    }
    if (i < retries - 1) {
      // Exponential backoff
      await new Promise(resolve => setTimeout(resolve, backoff * Math.pow(2, i)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("All retries failed");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { imageBase64 } = await req.json();
    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");

    if (!GEMINI_API_KEY) {
      console.error("Configuration Error: GEMINI_API_KEY is missing");
      return new Response(
        JSON.stringify({ error: "Le serveur n'est pas configuré correctement (clé API manquante)." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!imageBase64) {
      return new Response(
        JSON.stringify({ error: "Aucune image n'a été reçue." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Extract real MIME type and strip data URI prefix (supports jpeg, png, webp, heic, etc.)
    const mimeMatch = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
    const base64Data = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
    const imageSizeKB = Math.round((base64Data.length * 3) / 4 / 1024);

    const systemPrompt = `You are a professional chef assistant with image recognition capabilities. Analyze the recipe image and extract ALL recipes found. Return ONLY valid JSON with this exact structure:
{
  "recipes": [
    {
      "title": "Recipe name",
      "description": "Brief description",
      "difficulty": "facile" or "moyen" or "difficile",
      "prep_time": number (in minutes),
      "cook_time": number (in minutes),
      "servings": number,
      "category": "petit_dejeuner" or "dejeuner" or "diner" or "dessert" or "encas" or "vegetarien" or "vegan",
      "instructions": "Complete step-by-step instructions as a single text",
      "ingredients": [
        {
          "name": "number unit (g or kg or ml or l or cl or tasse or c.à.s or c.à.c or pièce) ingredient name",
        }
      ]
    }
  ]
}
IMPORTANT:
- Translate everything to French.
- If multiple recipes are visible in the image, extract ALL of them into the "recipes" array.
- For "difficulty": Be stricter. If a recipe has many ingredients (>8), complex steps, or takes long to prepare, mark it as "difficile". If it requires cooking techniques, mark as "moyen". Only very simple, quick recipes should be "facile". When in doubt between two levels, choose the harder one.
- If a value is missing or unclear, make a reasonable estimate.
- In the "instructions" field, preserve the exact formatting of the steps as it appears in the image: keep numbering, bullets, sub-steps, or titles if they exist. Every step or sub-step must be separated by a newline character "\n". Do not merge steps or rewrite their structure.
- Ensure the JSON is valid and parsable.
- DO NOT use markdown formatting (no \`\`\`json blocks). Return RAW JSON only.`;

    const CANDIDATE_MODELS = [
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
    ];

    let response: Response | null = null;
    let usedModel = "";
    let lastError: unknown = null;

    for (const model of CANDIDATE_MODELS) {
      try {
        const res = await fetchWithRetry(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{
                parts: [
                  { text: systemPrompt },
                  { inline_data: { mime_type: mimeType, data: base64Data } }
                ]
              }],
              generationConfig: {
                responseMimeType: "application/json",
                temperature: 0.2,
              },
            }),
          },
          2,
          800
        );

        if (res.ok) {
          response = res;
          usedModel = model;
          break;
        } else {
          const errBody = await res.text().catch(() => "");
          console.warn(`Model ${model} returned status ${res.status}:`, errBody);
          lastError = new Error(`Model ${model} error ${res.status}: ${errBody}`);
        }
      } catch (err: unknown) {
        console.warn(`Model ${model} attempt failed:`, err);
        lastError = err;
      }
    }

    if (!response) {
      const errMsg = lastError instanceof Error ? lastError.message : String(lastError);
      console.error("All Gemini candidate models failed:", errMsg);
      await notifyDiscordError("gemini_failed", errMsg, { mimeType, imageSizeKB: `${imageSizeKB} KB` });
      let userMessage = "L'assistant ne répond pas pour le moment. Veuillez réessayer plus tard.";
      if (errMsg.includes("429")) {
        userMessage = "Le service est temporairement surchargé. Veuillez patienter quelques instants.";
      }
      return new Response(
        JSON.stringify({ error: userMessage, details: errMsg }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const data = await response.json();
    const contentText: string | undefined = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!contentText) {
      console.error("Unexpected Gemini response format:", data);
      await notifyDiscordError("empty_response", JSON.stringify(data), { model: usedModel, mimeType, imageSizeKB: `${imageSizeKB} KB` });
      return new Response(
        JSON.stringify({ error: "L'assistant n'a pas renvoyé de contenu exploitable. L'image est peut-être floue ou ne contient pas de recette lisible." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Clean up the response text to ensure it's valid JSON
    const jsonMatch = contentText.match(/\{[\s\S]*}/);
    const jsonString = jsonMatch ? jsonMatch[0] : contentText;

    let recipe;
    try {
      recipe = JSON.parse(jsonString);
    } catch (e) {
      console.error("JSON parse error:", e);
      console.error("Raw content:", contentText);
      await notifyDiscordError("json_parse_error", `${e}\n\nRaw:\n${contentText.slice(0, 1200)}`, { model: usedModel, mimeType, imageSizeKB: `${imageSizeKB} KB` });
      return new Response(
        JSON.stringify({ error: "L'assistant a mal structuré sa réponse. Veuillez réessayer avec une photo plus claire." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Validate recipe structure slightly
    if (!recipe.recipes && !recipe.ingredients) {
      console.warn("Extracted JSON seems valid but empty or wrong schema", recipe);
    }

    return new Response(JSON.stringify({ recipes: recipe.recipes || (recipe.title ? [recipe] : []) }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Global Error Handler:", error);
    const errMsg = error instanceof Error ? `${error.message}\n${error.stack || ""}` : String(error);
    await notifyDiscordError("unhandled_exception", errMsg);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Une erreur inconnue est survenue",
        details: error instanceof Error ? error.stack : undefined
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
