---
title: "librats 4: the libp2p rematch, now with Go and Rust in the ring"
seoTitle: "librats 4 vs go, rust and js libp2p"
description: "librats 4 against go-libp2p, rust-libp2p and js-libp2p: 15x more throughput than Go on a lossy link, the least memory per peer, and 4x faster encryption."
pubDate: 2026-12-22
tags:
  - "C++"
  - "P2P"
  - "Networking"
  - "librats"
  - "libp2p"
  - "Benchmark"
  - "Native"
---

Take an ordinary connection: 100 megabits, 40 milliseconds there and back. Now lose one packet in every hundred, which is what a tired Wi-Fi router two walls away can do to you. How much of the 100 megabits is left?

For the version of [librats](https://github.com/librats/librats) I [wrote about in August](/blog/librats-vs-libp2p/), the answer turned out to be **1.8**. For librats 4, released this week, it is **79**.

That is the biggest thing that happened to the library since the last post, and I will get to how it works. I also owe you something. In August I compared librats only with the JavaScript version of libp2p, and admitted that Go was the rematch I wanted most. So here it is: Go, Rust and JavaScript, plus the old librats, all on one machine. librats comes out ahead in most of it, and where it doesn't, I say so.

## If you are new here

librats is a library that lets two programs talk directly over the internet, encrypted, with no server in between. It finds the other side, gets through home routers and delivers the messages. I use it in a [search engine](https://github.com/librats/rats-search) and in [ratcast](/blog/ratcast-introduction/), an app for calls and screen sharing. The core is C++, and you can use it from C, Node.js, Python, Java, Rust, Swift and React Native. The [introduction](/blog/librats-introduction/) covers the basics.

libp2p is the well-known name in the same field, the networking layer under IPFS and Ethereum. It is a specification with several implementations, each written from scratch in its own language, so "faster than libp2p" means nothing until you say which one.

librats is built the other way round: there is **one implementation for all languages**. The core is written once, in C++, and the other languages call that same core through thin bindings (FFI), nearly all of them over one small C interface. When the core learns to survive packet loss, Python, Node.js and Rust learn it on the same day, and a bug is fixed once.

## The network that loses packets

Real networks lose packets. Wi-Fi does it, mobile does it, long routes across the world do it. So I put a small program between the two sides that behaves like a 100 Mbit/s link and drops packets at random, and measured how much data arrived.

```chart
type: line
caption: "One transfer over an emulated 100 Mbit/s link with a 40 ms round trip. At 1 % loss librats 4 delivers 79 Mbit/s, go-libp2p 5, rust-libp2p 4 and the August librats 1.8."
title: What is left of 100 Mbit/s when packets get lost
subtitle: Median of 5 runs, 8 seconds each
better: higher
unit: Mbit/s
x: [0, 0.5, 1, 2, 5]
xLabel: "% of packets lost, in each direction"
colors:
  "librats 4, UDP": 1
  "go-libp2p, QUIC": 2
  "rust-libp2p, QUIC": 3
  "librats 2.1.4": 4
series:
  - name: "librats 4, UDP"
    values: [90.4, 80.1, 78.8, 76.8, 62.9]
    show: [1, 5]
  - name: "go-libp2p, QUIC"
    values: [94.0, 7.7, 5.0, 3.3, 1.7]
  - name: "rust-libp2p, QUIC"
    values: [92.3, 5.8, 4.0, 2.8, 1.3]
  - name: "librats 2.1.4"
    values: [82.3, 2.5, 1.8, 1.4, 0.7]
```

On a perfect link everybody is fine, and today's three libraries finish within a few percent of each other, with Go in front. Then half a percent of the packets go missing, and three of the four lines fall off a cliff. librats 4 stays up: at 1% loss it delivers 16 times more than Go and 20 times more than Rust. A download that takes it a minute takes them a quarter of an hour or longer.

### Why losing 1% costs 95%

Nobody tells a program how fast it may send. It has to guess, and for decades the standard guess has been: speed up until a packet gets lost, then slow down sharply. A lost packet is read as "the road is jammed".

Often it is. But on Wi-Fi a packet can be lost because somebody turned on the microwave. The road is empty, and the sender still hits the brakes, a hundred times over. There is even a formula for where that ends up:

$$\text{rate} \approx \frac{\text{packet size}}{\text{round trip}} \cdot \frac{1.22}{\sqrt{\text{loss}}}$$

Put in 1280 bytes, 40 ms and 1%, and you get about 3 Mbit/s. The speed of the link is not in the formula at all. You can buy a gigabit line and still get 3.

So Go and Rust are not badly written. go-libp2p's QUIC uses New Reno, rust-libp2p's uses CUBIC, and both do what their algorithm says. My own August version used Reno too, and did worse than either.

librats 4 runs **BBR** (version 3), an approach that came out of Google. Instead of waiting for an accident, it measures: how fast do packets really arrive, and how long is the trip when the road is clear? A lost packet is then one clue among several. The price is a much more complicated piece of code, and I spent a good part of the autumn's commits on teaching it about jitter, shallow buffers and senders that have little to say.

The fine print matters here:

* **This is random loss.** If packets are lost because the link really is full, slowing down is right, and the old algorithms behave well.
* **BBR is not the most polite neighbour.** In the simulator, sharing a 20 Mbit/s link with a Reno flow, BBR took 14 and left it 5. With a deeper queue they split it evenly.
* **It is an emulator, not your Wi-Fi.** It is the same for everybody, though, and that is what a comparison needs.

### What it feels like

Megabits matter when you move a big file. Most of the time you wait for something small: a picture, a page of messages, a piece of a map. So here is the time for one 24 KB answer to arrive when 2% of the packets get lost:

```chart
type: bar
scale: shared
caption: "Time for a 24 KB answer to arrive over a simulated 50 Mbit/s link with a 50 ms round trip and 2 % loss. Usually 35 ms instead of 135; in the slowest 1 % of cases 168 ms instead of 374."
panels:
  - title: Usually
    subtitle: Median
    better: lower
    unit: ms
    bars:
      - "librats 2.1.4": 135
      - "librats 4, UDP": 35
  - title: When you are unlucky
    subtitle: The slowest 1 % of answers take at least this long
    better: lower
    unit: ms
    bars:
      - "librats 2.1.4": 374
      - "librats 4, UDP": 168
    note: Both panels share one scale. Averages over 16 simulated runs.
```

On a slower and longer link, 10 Mbit/s and 100 ms, it is 72 ms instead of 268. The old version, once scared by a loss, sent the answer in several small portions and waited a full round trip between them. The new one usually sends it in one go.

A message that fits into a single packet, like a line of chat, gains almost nothing. It was already as fast as the wire allows, and if that one packet is lost, somebody still has to notice.

## What else is new since August

A lot: 205 commits between 2.1.4 and 4.0.1. The parts you would notice:

**A new UDP transport.** In August librats ran one ordered stream over UDP, and I listed "no QUIC" among its weaknesses. That stream is gone. The new transport is built the way QUIC is: every packet is encrypted on its own, and each kind of traffic gets its own lane. If a piece of a file goes missing, only the file waits. Your chat message, on another lane, goes ahead. It is still one socket for all peers, which is what makes getting through routers possible.

**Messages with an expiry date.** This one exists because of video. A video frame that arrives half a second late is garbage, and resending it only delays the next one. So now you can say how long a message is worth delivering:

```cpp
node.send(peer, "video", ByteView(frame), {150ms});
```

It arrives within 150 ms, repaired on the way if needed, or it is dropped whole. How well that works, according to the simulator in the repository:

| Live video, 30 seconds | Frames late by over 100 ms, or dropped |
|:--|--:|
| 1080p60 game stream, home internet | 0.1% |
| The same over Wi-Fi with reordered packets | 0.2% |
| The same over mobile, with losses in bursts | 1.2% |
| 4K60 over that Wi-Fi | 3.8% |
| A 4 Mbit/s call while sending a file to the same person | 0.1% |

When the simulated network goes dead for a full second, the picture is back on time one frame after it returns.

**Connections that survive a move.** If your address changes, say from Wi-Fi to mobile, a UDP connection follows you instead of dying.

**Meeting by key.** Two peers that share nothing but a key can find each other through a rendezvous node, next to the DHT and the local network. If a direct connection turns out to be impossible, a relay carries the bytes and cannot read them.

**More languages.** Rust and Swift bindings joined the repository, and the Python package is on PyPI.

**Packages for C++.** librats is now available through [vcpkg](https://vcpkg.io/en/package/librats), Microsoft's C++ package manager, and through [Conan Center](https://conan.io/center/recipes/librats). You no longer have to build it by hand to try it from C++.

**4.0 itself is the clean-up release.** It moved to C++20, and the parts every one of my projects kept reinventing (event loop, sockets, JSON, encryption) now live in one shared library. That sounds like housekeeping, until you measure the encryption.

| Same machine, one core | librats 2.1.4 | librats 4 | |
|:--|--:|--:|--:|
| Encrypting data (ChaCha20-Poly1305, 8 KB pieces) | 465 MB/s | 1959 MB/s | **4.2x** |
| One key exchange step (X25519), several per connection | 80.6 µs | 19.3 µs | **4.2x** |
| Hashing files (SHA-256) | 427 MB/s | 2502 MB/s | **5.9x** |

The old code was portable C, the same on every processor. The new code uses what a modern 64-bit CPU already has: vector instructions for the cipher, dedicated ones for the hash, wide multiplication for the keys. For a 64-byte message the gain is only 1.5x, because there is little to spread out.

## Old librats against new

Everything here was compiled with the same compiler and measured on the same laptop.

```chart
type: bar
caption: "librats 2.1.4 against 4.0.1 on one machine. Bulk transfer over UDP is 5 times faster, small messages 15 times. The new transport pays for it with 12 KB more memory per peer."
panels:
  - title: Large transfer over UDP
    better: higher
    unit: MB/s
    bars:
      - "librats 2.1.4": 150
      - "librats 4, UDP": 751
  - title: Large transfer over TCP
    better: higher
    unit: MB/s
    bars:
      - "librats 2.1.4": 357
      - "librats 4, TCP": 703
  - title: Small messages over UDP
    subtitle: 256 bytes each, thousands per second
    better: higher
    unit: k/s
    bars:
      - "librats 2.1.4": 175
      - "librats 4, UDP": 2595
  - title: Memory for one more UDP peer
    better: lower
    unit: KB
    bars:
      - "librats 2.1.4": 27
      - "librats 4, UDP": 39
    note: The new transport remembers more about each connection. The nearest QUIC below needs 104 KB.
```

One warning about the 15x. The old version made a system call for nearly every message, and those are expensive on Windows, where I ran this. In August the same old version managed 863 thousand messages a second on a Linux desktop. If you are on Linux, expect a smaller jump.

## New comparisons and measurements

Now everybody together. First, what it costs to simply exist:

```chart
type: bar
caption: "Memory of a node with nothing to do, and the price of each extra peer. Rust starts as small as librats; the difference shows once peers connect."
panels:
  - title: Memory of an idle node
    better: lower
    unit: MB
    decimals: 1
    bars:
      - "librats 4, UDP": 7.6
      - "librats 4, TCP": 7.5
      - "rust-libp2p, QUIC": 8.6
      - "rust-libp2p, TCP": 7.4
      - "go-libp2p, QUIC": 17.7
      - "go-libp2p, TCP": 17.2
      - "js-libp2p, TCP": 75.4
  - title: Memory for one more connected peer
    subtitle: Difference between 0 and 100 peers, after garbage collection
    better: lower
    unit: KB
    bars:
      - "librats 4, UDP": 39
      - "librats 4, TCP": 24
      - "rust-libp2p, QUIC": 104
      - "rust-libp2p, TCP": 45
      - "go-libp2p, QUIC": 176
      - "go-libp2p, TCP": 135
      - "js-libp2p, TCP": 220
```

This answers a question I left open in August: how much of the gap was my design, and how much was simply C++ against JavaScript? For an idle node it was the language. Rust starts as small as librats does. Per connected peer a real difference is left, and that part is design: librats needs two to three times less than Rust and about five times less than Go. A thousand peers over UDP would be about 40 MB here, 100 for Rust and 175 for Go.

(Please don't compare these with the August numbers. That was another machine, another system and another way of counting.)

Then the work itself:

```chart
type: bar
caption: "Large transfers and small messages over loopback. Over UDP librats is the fastest at both, and it sends the most small messages on any transport. Over TCP go-libp2p moves large data fastest."
panels:
  - title: Large transfer
    subtitle: 512 MB in 64 KB messages, encrypted
    better: higher
    unit: MB/s
    bars:
      - "librats 4, UDP": 751
      - "librats 4, TCP": 703
      - "rust-libp2p, QUIC": 519
      - "rust-libp2p, TCP": 900
      - "go-libp2p, QUIC": 190
      - "go-libp2p, TCP": 1194
      - "js-libp2p, TCP": 319
  - title: Small messages, one call each
    subtitle: 256 bytes each, thousands per second
    better: higher
    unit: k/s
    bars:
      - "librats 4, UDP": 2595
      - "librats 4, TCP": 1633
      - "rust-libp2p, QUIC": 574
      - "rust-libp2p, TCP": 442
      - "go-libp2p, QUIC": 472
      - "go-libp2p, TCP": 126
      - "js-libp2p, TCP": 213
```

**Over UDP, librats is the fastest at both.** For peer-to-peer this is the transport that counts, because it is the one that gets through home routers. Large transfers run 1.4 times faster than Rust's QUIC and 4 times faster than Go's.

**Over TCP, Go and Rust move large data faster**: 1194 and 900 MB/s against 703. Keep the scale in mind, though. 703 MB/s is more than 5 gigabits per second, encrypted, on one connection. Your network will give up long before librats does.

**Small messages are where librats shines**: 4.5 times more than the nearest rival, with one plain `send()` for each. It quietly glues neighbours together on the way out, so you get this without doing anything. A libp2p stream leaves that to you. If you write the batching yourself, go-libp2p over TCP reaches 4.2 million a second, the highest number in this post.

**The little things add up too.** librats has the cheapest handshake (1.4 ms of processor time over TCP, against 2.3 for Rust and 5.6 for Go) and the shortest round trip (22 µs, with everybody else at about 30 or more).

**From Node.js** the comparison is the most direct one, JavaScript against JavaScript:

| From Node.js, over TCP | librats | js-libp2p |
|:--|--:|--:|
| Memory of an idle node | **39 MB** | 75 MB |
| Memory for one more peer | **20 KB** | 220 KB |
| Start, Node.js included | **84 ms** | 445 ms |
| Small messages, one call each | **967 k/s** | 213 k/s |
| Large transfer | **435 MB/s** | 319 MB/s |
| Round trip, usual / slowest 1% | 48 / **95 µs** | **30** / 256 µs |

With batching written by hand js-libp2p draws level on small messages, at 998 thousand. Its usual round trip is shorter, because my binding has to hop between threads, but the slow ones are much slower.

## Numbers I almost believed

In August I listed the measurements that were wrong the first time. The tradition continues.

* **go-libp2p answered in 0.0 microseconds.** Impressive, until you learn that Go's clock on Windows ticks about twice per millisecond, and a round trip fits between two ticks. It now uses a finer clock, and the answer is 30.
* **Each new go-libp2p peer took *minus* 731 KB.** The garbage collector had cleaned up between my two readings. Now it is asked to run before both.

Neither was a bug in anybody's library. Both would have made a lovely chart.

## What librats still can't do

* **Talk to anything but librats.** To reach IPFS or anybody else's nodes, you need libp2p.
* **Run in a browser.** Still no WebRTC and no WebTransport. I said in August it was the gap I'd close first. I closed others.
* **Beat Go at raw TCP**, in large transfers and in hand-batched messages. Over UDP it already does.

It also grew: a bare node as a single Windows executable went from 1.8 to 2.8 MB. That is still less than half of the Rust one (6.6) and an eighth of the Go one (22.5).

## So which one?

| You want | Take |
|:--|:--|
| To join IPFS, Ethereum or anything already speaking libp2p | libp2p, no contest |
| Peers in the browser | js-libp2p |
| To move big files between servers with good links, in Go | go-libp2p over TCP |
| An app for real people on Wi-Fi and phones | librats |
| Live video, voice or game state | librats, this is what the expiry dates are for |
| A small device, or hundreds of peers on one | librats, it needs the least memory per peer |
| One library from C++, Python, Node.js, Java, Rust and Swift | librats |

## Check my numbers

All of this ran on one laptop (Ryzen AI 9 HX 370, Windows 11), over loopback, except the lossy link. The versions were librats 4.0.1 and 2.1.4, go-libp2p 0.55.0, rust-libp2p 0.57.1 and js-libp2p 3.6.0. Every figure in the comparison with libp2p is the median of five runs. The 24 KB answers and the live video come from librats' own network simulator, and the encryption figures from its crypto benchmark.

In August I never published the test programs, which was not great for a post full of claims. This time they are in the repository, in [`bench/cross`](https://github.com/librats/librats/tree/master/bench/cross), with the rules and the raw results of every run:

```bash
python bench/cross/cross.py build --old 2.1.4
python bench/cross/cross.py run --out results.json
python bench/cross/cross.py report results.json
```

It takes about a quarter of an hour. If you run it on Linux or on a Mac, I would love to see the result, especially if it disagrees with mine.

And if you just want to try the library, version 4 is on npm (`npm install librats`), on PyPI (`pip install librats`) and in the [repository](https://github.com/librats/librats). For C++ there are also vcpkg (`vcpkg install librats`) and Conan. New releases reach those two a little later, so check which version you are getting.
