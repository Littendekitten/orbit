import os
import json
import requests
from flask import Flask, request, jsonify
from flask_cors import CORS
import firebase_admin
from firebase_admin import credentials, firestore

app = Flask(__name__)
# CORS zorgt ervoor dat jouw frontend (GitHub Pages) mag praten met je backend (Render)
CORS(app) 

# ==========================================
# 1. VEILIGE FIREBASE KOPPELING
# ==========================================
try:
    firebase_creds_dict = json.loads(os.getenv("FIREBASE_JSON"))
    cred = credentials.Certificate(firebase_creds_dict)
    firebase_admin.initialize_app(cred)
    db = firestore.client()
    print("✅ Firebase succesvol verbonden!")
except Exception as e:
    print(f"❌ FIREBASE ERROR tijdens opstarten: {str(e)}")

# ==========================================
# 2. HUGGING FACE API SETUP (De Hersenen)
# ==========================================
HF_TOKEN = os.getenv("HF_TOKEN")
# We gebruiken Zephyr-7b-beta: snel, slim en gratis beschikbaar via de API
API_URL = "https://api-inference.huggingface.co/models/HuggingFaceH4/zephyr-7b-beta"
headers = {"Authorization": f"Bearer {HF_TOKEN}"}

# ==========================================
# 3. DE CHAT ROUTE
# ==========================================
@app.route('/chat', methods=['POST'])
def chat():
    data = request.json
    user_id = data.get("user_id", "anoniem")
    message = data.get("message", "")
    
    # Check of het bericht niet leeg is
    if not message:
        return jsonify({"reply": "Ik heb geen bericht ontvangen."})

    print(f"Binnenkomend bericht van {user_id}: {message}")
    
    # --- AI ANTWOORD OPHALEN ---
    try:
        # We formatteren de prompt zodat de AI snapt dat hij een assistent is
        prompt = f"<|system|>\nJe bent Orbit, een behulpzame AI-assistent. Geef beknopte, duidelijke antwoorden.\n<|user|>\n{message}\n<|assistant|>\n"
        payload = {
            "inputs": prompt, 
            "parameters": {
                "max_new_tokens": 200,
                "return_full_text": False, # Zorgt ervoor dat we alleen het antwoord krijgen, niet de vraag
                "temperature": 0.7
            }
        }
        
        # timeout=60 voorkomt dat de server oneindig blijft wachten
        response = requests.post(API_URL, headers=headers, json=payload, timeout=60)
        
        # Ging het goed bij Hugging Face?
        if response.status_code != 200:
            print(f"⚠️ DEBUG ERROR: API gaf code {response.status_code} - {response.text}")
            reply = f"Mijn hersenen geven een error (Code {response.status_code}). Check de Render logs!"
        else:
            response_data = response.json()
            if isinstance(response_data, list) and 'generated_text' in response_data[0]:
                reply = response_data[0]['generated_text'].strip()
            else:
                reply = "Ik ontving een vreemd antwoord van de API. Check de logs."
                print(f"⚠️ DEBUG VREEMD ANTWOORD: {response_data}")
                
    except Exception as e:
        print(f"❌ DEBUG CRASH tijdens API call: {str(e)}")
        reply = f"Mijn verbinding met de AI-server is even verbroken. Fout: {str(e)}"

    # --- OPSLAAN IN FIRESTORE ---
    try:
        # Dit pad komt precies overeen met wat we in je Firebase Rules hebben gezet
        db.collection('users').document(user_id).collection('sessions').document('default').collection('messages').add({
            "role": "user",
            "content": message,
            "timestamp": firestore.SERVER_TIMESTAMP
        })
        
        db.collection('users').document(user_id).collection('sessions').document('default').collection('messages').add({
            "role": "assistant",
            "content": reply,
            "timestamp": firestore.SERVER_TIMESTAMP
        })
        print("✅ Chat opgeslagen in database!")
    except Exception as e:
        print(f"❌ DEBUG DATABASE ERROR: {str(e)}")
        # We crashen niet, we sturen het antwoord alsnog naar de gebruiker
    
    return jsonify({"reply": reply})

# ==========================================
# 4. SERVER STARTEN
# ==========================================
if __name__ == '__main__':
    # Render gebruikt standaard poort 10000
    port = int(os.environ.get("PORT", 10000))
    print(f"🚀 Orbit Server start op poort {port}...")
    app.run(host='0.0.0.0', port=port)
