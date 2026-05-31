import os
import json
import requests
import socket
from flask import Flask, request, jsonify
from flask_cors import CORS
from urllib3.util.retry import Retry
from requests.adapters import HTTPAdapter
import firebase_admin
from firebase_admin import credentials, firestore

app = Flask(__name__)
CORS(app)

# 1. Firebase Initialisatie
try:
    firebase_creds_dict = json.loads(os.getenv("FIREBASE_JSON"))
    cred = credentials.Certificate(firebase_creds_dict)
    firebase_admin.initialize_app(cred)
    db = firestore.client()
except Exception as e:
    print(f"❌ Firebase Error: {e}")

# 2. Robuuste API Setup met Retry-logica (tegen NameResolutionError)
HF_TOKEN = os.getenv("HF_TOKEN")
API_URL = "https://api-inference.huggingface.co/models/HuggingFaceH4/zephyr-7b-beta"
headers = {"Authorization": f"Bearer {HF_TOKEN}"}

# Maak een sessie die tot 5x opnieuw probeert bij netwerkfouten
session = requests.Session()
retries = Retry(total=5, backoff_factor=2, status_forcelist=[500, 502, 503, 504])
session.mount('https://', HTTPAdapter(max_retries=retries))

@app.route('/chat', methods=['POST'])
def chat():
    data = request.json
    user_id = data.get("user_id", "anoniem")
    message = data.get("message", "")
    
    try:
        # Prompt template voor betere AI antwoorden
        prompt = f"<|system|>\nJe bent Orbit, een AI-assistent.\n<|user|>\n{message}\n<|assistant|>\n"
        payload = {"inputs": prompt, "parameters": {"max_new_tokens": 150, "return_full_text": False}}
        
        # Gebruik de sessie met retries
        response = session.post(API_URL, headers=headers, json=payload, timeout=45)
        
        if response.status_code == 200:
            response_data = response.json()
            reply = response_data[0]['generated_text'].strip() if isinstance(response_data, list) else "Geen antwoord."
        else:
            reply = f"AI fout ({response.status_code}): {response.text[:50]}"
            
    except Exception as e:
        print(f"❌ DEBUG CRASH: {str(e)}")
        reply = "Mijn verbinding met de AI-server is even verbroken. Fout: Netwerkprobleem."

    # Opslaan in Firestore
    try:
        db.collection('users').document(user_id).collection('sessions').document('default').collection('messages').add({
            "role": "assistant", "content": reply, "timestamp": firestore.SERVER_TIMESTAMP
        })
    except:
        pass
    
    return jsonify({"reply": reply})

if __name__ == '__main__':
    port = int(os.environ.get("PORT", 10000))
    app.run(host='0.0.0.0', port=port)
