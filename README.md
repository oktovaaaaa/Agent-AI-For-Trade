# Aranter

A bot that screens stocks on the Indonesia Stock Exchange and sends the signals to WhatsApp. The interface is in Indonesian.

![Aranter](readme/cover.webp)

**Website:** [aranter.web.id](https://aranter.web.id)

## How it works

1. **Screen the market.** The bot picks stocks by price and unusual volume with the TradingView screener.
2. **Check each stock** on three timeframes: daily, 1 hour, and 15 minutes. It looks for the RallyGood green dot.
3. **Add the levels.** Nearby supply and demand come from Smart Money Concepts, and the trend from DonAlt EMA.
4. **Send the summary** to WhatsApp and publish it on the website.

| Every signal, stock by stock | The AI agent office |
| --- | --- |
| ![Signals](readme/signals.webp) | ![AI agent office](readme/ai-office.webp) |

The 3D office that shows the bot at work has its own repository: [AI-Agent-Office-For-Aranter](https://github.com/oktovaaaaa/AI-Agent-Office-For-Aranter).

The signals are not financial advice. Always do your own research.

Screening rules and how to run the bot: [FLOW.md](FLOW.md).

## Credits

Made by [Oktova Yoga Praditia Samosir](https://www.oktovaaaaa.id).
