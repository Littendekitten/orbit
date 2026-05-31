from flask import Flask, render_template
import os

app = Flask(__name__)

# Hier staan je routes...
@app.route('/')
def home():
    return render_template('index.html')

if __name__ == '__main__':
    # DEZE REGEL IS CRUCIAAL VOOR FLY.IO
    # Hij kijkt eerst of er een PORT is ingesteld door Fly (8080)
    # Zo niet, dan gebruikt hij 8080 als fallback
    port = int(os.environ.get("PORT", 8080))
    
    # host='0.0.0.0' is nodig zodat de server van buitenaf bereikbaar is
    app.run(host='0.0.0.0', port=port)
