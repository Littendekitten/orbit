from flask import Flask, request, jsonify, render_template
from flask_cors import CORS
import os
import requests
import time

app = Flask(__name__, template_folder='templates')
CORS(app)

hf_token = os.environ.get("HF_TOKEN")
MODEL_ID = "Littendekitten/Orbit-AI"
API_URL = f"https://api-inference.huggingface.co/models/{MODEL_ID}"
headers = {"Authorization": f"Bearer {hf_token}"}

# Gebruik een Session object voor stabielere verbindingen
session = requests.Session()

@app.route('/')
def home():
    return render_template('index.html')

@app.route('/chat', methods=['POST'])
def chat():
    data = request.json
    user_message = data.get('message', '')
    
    if not hf_token:
        return jsonify({"reply": "⚠️ Oeps! HF_TOKEN is niet gevonden op de server."})

    payload = {"inputs": user_message, "parameters": {"max_new_tokens": 250, "temperature": 0.7, "return_full_text": False}}
    
    max_pogingen = 3
    for poging in range(max_pogingen):
        try:
            # Gebruik de session in plaats van requests.post
            response = session.post(API_URL, headers=headers, json=payload, timeout=20)
            response.raise_for_status() # Geeft fout als status code niet 200 is
            result = response.json()
            
            if isinstance(result, list) and len(result) > 0 and 'generated_text' in result[0]:
                return jsonify({"reply": result[0]['generated_text'].strip()})
            return jsonify({"reply": str(result)})
            
        except Exception as e:
            if poging < max_pogingen - 1:
                time.sleep(2)
                continue
            return jsonify({"reply": f"💻 Verbindingsfout: {str(e)}"})

if __name__ == '__main__':
    port = int(os.environ.get("PORT", 8080))
    app.run(host='0.0.0.0', port=port)
