from flask import Flask, request, jsonify
from flask_cors import CORS
import os
import requests
import time

app = Flask(__name__)

# Laat elke website (inclusief jouw GitHub Pages) toe om met deze API te praten
CORS(app, resources={r"/*": {"origins": "*"}})

hf_token = os.environ.get("HF_TOKEN")
MODEL_ID = "Littendekitten/Orbit-AI"
API_URL = f"https://router.huggingface.co/hf-inference/models/{MODEL_ID}"
headers = {"Authorization": f"Bearer {hf_token}"}

# Gebruik een Session object voor stabielere verbindingen
session = requests.Session()

@app.route('/')
def home():
    return jsonify({
        "status": "Orbit API is online!", 
        "frontend": "Ga naar je GitHub Pages URL om te chatten."
    })

@app.route('/chat', methods=['POST', 'OPTIONS'])
def chat():
    if request.method == "OPTIONS":
        return jsonify({"status": "ok"}), 200

    data = request.get_json(silent=True) or {}
    user_message = data.get('message', '')
    
    if not hf_token:
        return jsonify({"reply": "⚠️ Oeps! HF_TOKEN is niet gevonden op de server."})

    if not user_message:
        return jsonify({"reply": "⚠️ Ik heb geen bericht ontvangen."})

    # We maken de parameters iets simpeler (return_full_text weggehaald voor de router)
    payload = {
        "inputs": user_message, 
        "parameters": {
            "max_new_tokens": 250, 
            "temperature": 0.7
        }
    }
    
    max_pogingen = 3
    for poging in range(max_pogingen):
        try:
            response = session.post(API_URL, headers=headers, json=payload, timeout=20)
            
            # Probeer ALTIJD de JSON van Hugging Face te lezen, ook bij een fout!
            try:
                result = response.json()
            except ValueError:
                result = None

            # Als Hugging Face een foutcode geeft (zoals 400), laat dan de ECHTE reden zien
            if response.status_code != 200:
                if result and "error" in result:
                    return jsonify({"reply": f"⚠️ Hugging Face zegt ({response.status_code}): {result['error']}"})
                return jsonify({"reply": f"⚠️ Server Fout ({response.status_code}): {response.text[:200]}"})

            # Als alles 100% goed is gegaan (Status 200)
            if isinstance(result, list) and len(result) > 0 and 'generated_text' in result[0]:
                return jsonify({"reply": result[0]['generated_text'].strip()})
            return jsonify({"reply": str(result)})
            
        except Exception as e:
            if poging < max_pogingen - 1:
                time.sleep(2)
                continue
            return jsonify({"reply": f"💻 Netwerkfout: {str(e)}"})

if __name__ == '__main__':
    port = int(os.environ.get("PORT", 8080))
    app.run(host='0.0.0.0', port=port)
