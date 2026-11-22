# Flashcard Maker - Web App (Localhost & Vercel Ready)

Modern, high-yield flashcard generator built with **Next.js 14**, **Tailwind CSS**, and **Qwen 2.5 3B**.

---

## 1. Quick Start (Run on Localhost)

### Terminal 1: Next.js Frontend
```bash
cd web
npm install
npm run dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.

### Terminal 2 (Optional for Local Qwen 3B Apple MLX):
To use your native Apple Silicon Qwen 3B model via `DocExtract.py`:
```bash
python api_server.py
```
> **Note:** Even without running the Python server, the web app works immediately using either **Ollama** (`http://localhost:11434`) or built-in fast heuristic parsing!

---

## 2. Deploying to Vercel

1. Push your repository to **GitHub**:
   ```bash
   git add web api_server.py
   git commit -m "Add Vercel-ready Next.js flashcard generator"
   git push
   ```
2. In the [Vercel Dashboard](https://vercel.com/new):
   * Select your repository.
   * Set **Root Directory** to `web`.
   * (Optional) Under **Environment Variables**, set:
     * `LLM_API_BASE`: e.g. `https://openrouter.ai/api/v1` (or your cloud Qwen endpoint)
     * `LLM_API_KEY`: your cloud API key
     * `LLM_MODEL`: e.g. `qwen/qwen-2.5-7b-instruct` or `qwen/qwen-2.5-3b-instruct`
   * Click **Deploy**.

---

## 3. Features Included

* **3D Flip Card Study Mode:** Spacebar or click to flip, Left/Right arrow keys to navigate, progress bar, shuffle, and master tracking.
* **Deck Editor:** Edit cards inline, delete unwanted cards, or add custom cards.
* **1-Click Anki Export:** Downloads `.txt` file formatted with tab separation (`Front \t Back`), directly compatible with Anki's `File -> Import`.
* **Multiple Export Formats:** Anki TSV, JSON, and Markdown.
