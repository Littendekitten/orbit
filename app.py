from flask import Flask, request, jsonify, render_template
from flask_cors import CORS
import os
import requests
import time  # NIEUW: Dit hebben we nodig om Python even te laten wachten

app = Flask(__name__, template_folder='templates')
CORS(app)

hf_token = os.environ.get("HF_TOKEN")
MODEL_ID = "Littendekitten/Orbit-AI"
API_URL = f"https://api-inference.huggingface.co/models/{MODEL_ID}"
headers = {"Authorization": f"Bearer {hf_token}"}

@app.route('/')
def home():
    return render_template('index.html')

@app.route('/chat', methods=['POST'])
def chat():
    data = request.json
    user_message = data.get('message', '')
    
    print(f"Bericht ontvangen: {user_message}")

    if not hf_token:
        return jsonify({"reply": "⚠️ Oeps! HF_TOKEN is niet gevonden op de server."})

    # --- NIEUW: Slimme retry-loop voor de slaapstand ---
    max_pogingen = 3
    for poging in range(max_pogingen):
        try:
            payload = {
                "inputs": user_message,
                "parameters": {
                    "max_new_tokens": 250,
                    "temperature": 0.7,
                    "return_full_text": False
                }
            }
            # Timeout toegevoegd zodat hij niet oneindig blijft hangen
            response = requests.post(API_URL, headers=headers, json=payload, timeout=15)
            
            # Als we hier aankomen, is het gelukt! Breek uit de loop.
            break 
            
        except requests.exceptions.RequestException as e:
            if poging < max_pogingen - 1:
                print(f"Netwerk dipje. Server haalt even adem... poging {poging + 2} in 1.5 seconde.")
                time.sleep(1.5) # Wacht 1,5 seconde en probeer opnieuw
            else:
                return jsonify({"reply": f"💻 Netwerkfout naar HF na {max_pogingen} pogingen: {str(e)}"})
    # ---------------------------------------------------

    # Resultaat verwerken
    try:
        result = response.json()
    except ValueError:
        return jsonify({"reply": f"⚠️ HF API Error (Status {response.status_code}): {response.text[:150]}"})
    
    if isinstance(result, list) and len(result) > 0 and 'generated_text' in result[0]:
        ai_reply = result[0]['generated_text'].strip()
    elif isinstance(result, dict) and 'error' in result:
        ai_reply = f"⚠️ Hugging Face zegt: {result['error']}"
    else:
        ai_reply = f"🤔 Vreemd antwoord van HF: {str(result)}"
    
    return jsonify({"reply": ai_reply})

if __name__ == '__main__':
    port = int(os.environ.get("PORT", 8080))
    app.run(host='0.0.0.0', port=port)