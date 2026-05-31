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
API_URL = f"https://api-inference.huggingface.co/models/{MODEL_ID}"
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
    # Zorgt ervoor dat pre-flight CORS checks (OPTIONS) direct slagen
    if request.method == "OPTIONS":
        return jsonify({"status": "ok"}), 200

    # get_json(silent=True) voorkomt de 500 error als de data geen perfecte JSON is
    data = request.get_json(silent=True) or {}
    user_message = data.get('message', '')
    
    if not hf_token:
        return jsonify({"reply": "⚠️ Oeps! HF_TOKEN is niet gevonden op de server."})

    if not user_message:
        return jsonify({"reply": "⚠️ Ik heb geen bericht ontvangen."})

    payload = {
        "inputs": user_message, 
        "parameters": {
            "max_new_tokens": 250, 
            "temperature": 0.7, 
            "return_full_text": False
        }
    }
    
    max_pogingen = 3
    for poging in range(max_pogingen):
        try:
            response = session.post(API_URL, headers=headers, json=payload, timeout=20)
            response.raise_for_status() 
            result = response.json()
            
            if isinstance(result, list) and len(result) > 0 and 'generated_text' in result[0]:
                return jsonify({"reply": result[0]['generated_text'].strip()})
            return jsonify({"reply": str(result)})
            
        except Exception as e:
            if poging < max_pogingen - 1:
                time.sleep(2)
                continue
            return jsonify({"reply": f"💻 Verbindingsfout naar Hugging Face: {str(e)}"})

if __name__ == '__main__':
    port = int(os.environ.get("PORT", 8080))
    app.run(host='0.0.0.0', port=port)
