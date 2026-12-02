import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_CHAIN_ID_HEX,
  BASE_SEPOLIA_CONFIG,
  USDC_CONTRACT_ADDRESS,
  USDC_EIP712_DOMAIN,
  SHOP_CONTRACT_ADDRESS,
  RELAY_PURCHASE_URL,
  ERC20_ABI,
  SHOP_ABI
} from './web3Config.js';

// Tipe EIP-712 untuk USDC receiveWithAuthorization (EIP-3009)
const RECEIVE_WITH_AUTHORIZATION_TYPES = {
  ReceiveWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};

// Kode error dari relayer (api/relay-purchase.js) → alasan untuk pesan di main.js (WEB3_ERROR_TEXT)
const RELAY_ERROR_REASON = {
  balance: 'balance',
  inactive: 'inactive',
  expired: 'failed',
  used: 'failed',
  invalid_signature: 'failed',
  rejected: 'failed',
  rate_limited: 'relayer',
  relayer_out_of_gas: 'relayer',
  not_configured: 'relayer',
  send_failed: 'relayer',
  rpc: 'relayer',
  shop_not_deployed: 'unavailable',
};

// ethers dimuat hanya saat wallet dipakai (sejak 0.14.0), supaya bundle awal kecil.
let _ethersMod = null;
async function getEthers() {
  if (!_ethersMod) {
    const mod = await import('ethers');
    _ethersMod = mod.ethers;
  }
  return _ethersMod;
}

// Pesan untuk pemain. main.js menampilkannya sebagai notice di dalam game (dulu alert() browser).
const notify = (text) => window.dispatchEvent(new CustomEvent('web3:notice', { detail: text }));

/**
 * Error transaksi dengan alasan yang dibaca main.js untuk pesan ke pemain:
 * 'rejected' (dibatalkan di wallet) | 'balance' (USDC kurang) | 'network' (bukan Base Sepolia) | 'inactive' | 'failed'
 */
function web3Error(reason, message, cause) {
  const e = new Error(message);
  e.reason = reason;
  e.cause = cause;
  return e;
}
// Pemain menekan Disconnect: jangan sambung ulang diam-diam saat game dibuka lagi, dan tampilkan pemilih akun
// MetaMask saat menyambung lagi (supaya bisa ganti akun). Dihapus setelah tersambung lagi.
const DISCONNECTED_KEY = 'zootoss-wallet-disconnected';
const wasDisconnected = () => { try { return localStorage.getItem(DISCONNECTED_KEY) === '1'; } catch { return false; } };
const setDisconnected = (on) => { try { on ? localStorage.setItem(DISCONNECTED_KEY, '1') : localStorage.removeItem(DISCONNECTED_KEY); } catch { /* storage diblokir */ } };

const isUserRejection = (err) =>
  err?.code === 4001 || err?.code === 'ACTION_REJECTED' || /user (rejected|denied)/i.test(err?.message || '');

class Web3Manager {
  constructor() {
    this.provider = null;
    this.signer = null;
    this.shopContract = null;
    this.usdcContract = null;
    this.account = null;
    this.ethereum = null; // provider EIP-1193 yang dipilih (MetaMask kalau ada beberapa wallet)
    this.isConnecting = false;
    this._listening = false;
    this._publicProvider = null;
    // Alamat toko bisa diganti lewat localStorage HANYA di dev server (untuk mencoba kontrak lain).
    // Di build rilis selalu SHOP_CONTRACT_ADDRESS: pemain meng-approve USDC ke alamat ini, jadi tidak boleh bisa dibelokkan.
    this.shopAddress = (import.meta.env.DEV && localStorage.getItem('zootoss_shop_addr')) || SHOP_CONTRACT_ADDRESS;
  }

  isMetaMaskAvailable() {
    return typeof window !== 'undefined' && Boolean(window.ethereum);
  }

  isMobileDevice() {
    if (typeof navigator === 'undefined') return false;
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  }

  /**
   * Buka URL dApp langsung di dalam in-app browser MetaMask Mobile
   */
  openMetaMaskDeepLink() {
    const rawUrl = window.location.href;
    const cleanUrl = rawUrl.replace(/^https?:\/\//, '');

    // Coba buka aplikasi MetaMask terlebih dahulu jika di Android
    if (/Android/i.test(navigator.userAgent)) {
      window.location.href = `dapp://${cleanUrl}`;
      setTimeout(() => {
        window.location.href = `https://metamask.app.link/dapp/${cleanUrl}`;
      }, 500);
    } else {
      window.location.href = `https://metamask.app.link/dapp/${cleanUrl}`;
    }
  }

  /** Provider wallet: MetaMask kalau ada beberapa wallet terpasang. */
  pickEthereum() {
    const eth = window.ethereum;
    return eth?.providers ? (eth.providers.find(p => p.isMetaMask) || eth) : eth;
  }

  async connectWallet() {
    // Di HP tanpa wallet (mis. Chrome Android biasa): tampilkan panduan membuka game di browser MetaMask
    if (!this.isMetaMaskAvailable()) {
      if (this.isMobileDevice()) {
        window.dispatchEvent(new CustomEvent('web3:showMobileModal', { detail: { url: window.location.href } }));
        return null;
      }
      notify('NO WALLET FOUND · INSTALL METAMASK TO USE THE USDC SHOP');
      return null;
    }

    try {
      this.isConnecting = true;
      const ethereum = this.pickEthereum();
      // Setelah Disconnect: minta izin ulang supaya MetaMask menampilkan pemilih akun (eth_requestAccounts saja
      // langsung mengembalikan akun lama kalau situs masih diizinkan). Wallet yang tidak mendukung: lanjut biasa.
      if (wasDisconnected()) {
        try {
          await ethereum.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
        } catch (permErr) {
          if (isUserRejection(permErr)) throw permErr;
          console.warn('[web3] wallet_requestPermissions not supported:', permErr);
        }
      }
      const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
      if (!accounts || accounts.length === 0) throw new Error('No account returned by the wallet');
      setDisconnected(false);
      return await this._setup(ethereum, accounts[0]);
    } catch (err) {
      console.error('[web3] connect failed:', err);
      notify(isUserRejection(err) ? 'WALLET CONNECTION CANCELLED' : 'COULD NOT CONNECT THE WALLET');
      return null;
    } finally {
      this.isConnecting = false;
    }
  }

  /**
   * Sambung ulang tanpa pop-up kalau situs ini sudah pernah diizinkan wallet (eth_accounts tidak memunculkan dialog).
   * Tidak dilakukan kalau pemain terakhir menekan Disconnect, kecuali afterSignIn (baru login wallet di Account).
   * ethers hanya dimuat kalau memang ada akun yang terhubung.
   */
  async reconnectSilently({ afterSignIn = false } = {}) {
    if (this.account) return this.account;
    if (!this.isMetaMaskAvailable()) return null;
    if (afterSignIn) setDisconnected(false);
    else if (wasDisconnected()) return null;
    try {
      const ethereum = this.pickEthereum();
      const accounts = await ethereum.request({ method: 'eth_accounts' });
      if (!accounts || accounts.length === 0) return null;
      return await this._setup(ethereum, accounts[0], { switchNetwork: false });
    } catch (err) {
      console.warn('[web3] silent reconnect skipped:', err);
      return null;
    }
  }

  async _setup(ethereum, account, { switchNetwork = true } = {}) {
    const ethers = await getEthers();
    try {
      this.shopAddress = ethers.utils.getAddress(this.shopAddress);
    } catch {
      localStorage.removeItem('zootoss_shop_addr');
      this.shopAddress = ethers.utils.getAddress(SHOP_CONTRACT_ADDRESS);
    }
    this.ethereum = ethereum;
    this.provider = new ethers.providers.Web3Provider(ethereum, 'any');
    this.account = account;
    this.signer = this.provider.getSigner();

    // Coba pindah ke Base Sepolia (tidak fatal: wallet HP kadang menolak pindah otomatis)
    if (switchNetwork) {
      try {
        await this.switchToBaseSepolia();
      } catch (switchErr) {
        console.warn('[web3] network switch skipped/rejected:', switchErr);
      }
    }
    this._makeContracts(ethers);

    if (!this._listening && ethereum.on) {
      this._listening = true;
      ethereum.on('accountsChanged', (accs) => {
        if (!this.account) return; // sudah Disconnect: ganti akun di MetaMask tidak menyambung ulang
        if (!accs || accs.length === 0) {
          this.disconnect();
        } else {
          this.account = accs[0];
          this.signer = this.provider.getSigner();
          this._makeContracts(ethers);
          window.dispatchEvent(new CustomEvent('web3:accountChanged', { detail: this.account }));
        }
      });
      ethereum.on('chainChanged', (chainId) => {
        // Pindah KE Base Sepolia (mis. dipindahkan game sendiri saat menekan Beli): lanjut tanpa reload, supaya
        // pembelian yang sedang berjalan tidak terputus. Dulu selalu reload → klik Beli pertama selalu batal.
        // Pindah ke jaringan lain: muat ulang seperti biasa.
        if (this.account && parseInt(chainId, 16) === BASE_SEPOLIA_CHAIN_ID) {
          this.provider = new ethers.providers.Web3Provider(ethereum, 'any');
          this.signer = this.provider.getSigner();
          this._makeContracts(ethers);
          window.dispatchEvent(new CustomEvent('web3:chainChanged'));
          return;
        }
        window.location.reload();
      });
    }
    return this.account;
  }

  _makeContracts(ethers) {
    this.shopContract = new ethers.Contract(this.shopAddress, SHOP_ABI, this.signer);
    this.usdcContract = new ethers.Contract(USDC_CONTRACT_ADDRESS, ERC20_ABI, this.signer);
  }

  async isOnBaseSepolia() {
    if (!this.ethereum) return false;
    const id = await this.ethereum.request({ method: 'eth_chainId' });
    return parseInt(id, 16) === BASE_SEPOLIA_CHAIN_ID;
  }

  async switchToBaseSepolia() {
    // Pakai provider yang dipilih saat connect (bukan selalu window.ethereum, yang bisa wallet lain)
    const eth = this.ethereum || window.ethereum;
    if (!eth) return;
    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: BASE_SEPOLIA_CHAIN_ID_HEX }],
      });
    } catch (switchError) {
      if (switchError.code === 4902) {
        await eth.request({
          method: 'wallet_addEthereumChain',
          params: [BASE_SEPOLIA_CONFIG],
        });
      } else {
        throw switchError;
      }
    }
  }

  /**
   * Provider untuk membaca kontrak: wallet kalau sudah di Base Sepolia (data paling baru setelah transaksi),
   * selain itu RPC publik Base Sepolia, supaya pembelian tetap bisa dibaca walau wallet sedang di jaringan lain.
   */
  async _reader() {
    const ethers = await getEthers();
    if (this.provider && await this.isOnBaseSepolia().catch(() => false)) return this.provider;
    this._publicProvider ??= new ethers.providers.StaticJsonRpcProvider(BASE_SEPOLIA_CONFIG.rpcUrls[0], BASE_SEPOLIA_CHAIN_ID);
    return this._publicProvider;
  }

  async _shopReader() {
    const ethers = await getEthers();
    return new ethers.Contract(this.shopAddress, SHOP_ABI, await this._reader());
  }

  async getUsdcBalance() {
    if (!this.account) return '0.00';
    try {
      const ethers = await getEthers();
      const usdc = new ethers.Contract(USDC_CONTRACT_ADDRESS, ERC20_ABI, await this._reader());
      const bal = await usdc.balanceOf(this.account);
      return (+ethers.utils.formatUnits(bal, 6)).toFixed(2);
    } catch (e) {
      console.warn('[web3] could not read USDC balance:', e);
      return '0.00';
    }
  }

  /** Item toko dari kontrak: harga (USDC, 6 desimal), unit per pembelian, aktif atau tidak. */
  async getItem(itemId) {
    const ethers = await getEthers();
    const shop = await this._shopReader();
    const it = await shop.items(itemId);
    return {
      name: it.name,
      priceUnits: it.priceUsdc,
      price: (+ethers.utils.formatUnits(it.priceUsdc, 6)).toFixed(2),
      quantity: it.quantity.toNumber(),
      active: it.active,
    };
  }

  /** Kunci save untuk pembelian wallet ini di kontrak ini (lihat gameState.applyWeb3Inventory). */
  inventoryKey() {
    return `${this.shopAddress}:${this.account}`.toLowerCase();
  }

  /**
   * Total item yang pernah dibeli wallet ini (on-chain; tidak pernah berkurang) dan unit Power per pembelian.
   * @returns {Promise<{ powerUnits: number, baitUnits: number, powerPerBuy: number } | null>}
   */
  async getInventory() {
    if (!this.account) return null;
    const shop = await this._shopReader();
    const [inv, powerItem] = await Promise.all([shop.getPlayerInventory(this.account), shop.items(1)]);
    return {
      powerUnits: inv.powerBuff.toNumber(),
      baitUnits: inv.legendaryBaits.toNumber(),
      powerPerBuy: powerItem.quantity.toNumber() || 100,
    };
  }

  /**
   * Beli item toko hanya dengan USDC, tanpa ETH (sejak 0.18.0):
   * 1. Pemain menandatangani izin USDC ReceiveWithAuthorization (EIP-3009) sebesar harga item ke kontrak toko.
   *    Ini tanda tangan, bukan transaksi: tidak butuh ETH. Nonce = keccak256(itemId, salt), jadi izin ini hanya
   *    bisa dipakai untuk item ini, sekali, dan berlaku 1 jam.
   * 2. Relayer (api/relay-purchase.js) mengirim buyItemWithAuthorization dan membayar gas.
   * Harga dibaca dari kontrak saat itu juga. Item TIDAK dikreditkan di sini: main.js membaca ulang inventory
   * on-chain (getInventory) supaya sumber kebenarannya kontrak.
   * @returns {Promise<{ success: true, txHash: string, item: object } | null>} null = wallet tidak tersambung
   */
  async buyShopItem(itemId) {
    if (!this.account) {
      const connected = await this.connectWallet();
      if (!connected) return null;
    }

    try {
      await this.switchToBaseSepolia();
    } catch (err) {
      throw web3Error(isUserRejection(err) ? 'rejected' : 'network', 'Switch the wallet to Base Sepolia', err);
    }

    // Kontrak toko harus benar-benar ada di alamat ini (dulu alamatnya kosong → semua pembelian "TRANSACTION FAILED")
    if (!(await this.isShopDeployed())) throw web3Error('unavailable', `No shop contract at ${this.shopAddress} on Base Sepolia`);

    const item = await this.getItem(itemId);
    if (!item.active) throw web3Error('inactive', 'Item is not for sale');

    const ethers = await getEthers();
    const reader = await this._reader();
    const balance = await new ethers.Contract(USDC_CONTRACT_ADDRESS, ERC20_ABI, reader).balanceOf(this.account);
    if (balance.lt(item.priceUnits)) throw web3Error('balance', `Need ${item.price} USDC on Base Sepolia`);

    // 1. Tanda tangan izin USDC (tanpa gas)
    const salt = ethers.utils.hexlify(ethers.utils.randomBytes(32));
    const validAfter = 0;
    const validBefore = Math.floor(Date.now() / 1000) + 60 * 60;
    const domain = { ...USDC_EIP712_DOMAIN, chainId: BASE_SEPOLIA_CHAIN_ID, verifyingContract: USDC_CONTRACT_ADDRESS };
    const message = {
      from: this.account,
      to: this.shopAddress,
      value: item.priceUnits.toString(),
      validAfter,
      validBefore,
      nonce: ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(['uint256', 'bytes32'], [itemId, salt])),
    };
    let signature;
    try {
      signature = await this.signer._signTypedData(domain, RECEIVE_WITH_AUTHORIZATION_TYPES, message);
    } catch (err) {
      throw web3Error(isUserRejection(err) ? 'rejected' : 'failed', err?.message || 'Signing failed', err);
    }

    // 2. Relayer mengirim transaksinya
    let res, body = {};
    try {
      res = await fetch(RELAY_PURCHASE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemId, buyer: this.account, validAfter, validBefore, salt, signature }),
      });
      body = await res.json().catch(() => ({}));
    } catch (err) {
      throw web3Error('relayer', 'Could not reach the purchase relayer', err);
    }
    if (!res.ok || !body.txHash) {
      throw web3Error(RELAY_ERROR_REASON[body.error] || 'relayer', `Relayer: ${body.error || res.status}`);
    }

    // 3. Tunggu transaksi masuk blok
    try {
      const receipt = await reader.waitForTransaction(body.txHash, 1, 120_000);
      if (!receipt || receipt.status !== 1) throw new Error(`Purchase transaction ${body.txHash} failed`);
      return { success: true, txHash: body.txHash, item };
    } catch (err) {
      throw web3Error('failed', err?.message || 'Transaction failed', err);
    }
  }

  /** Ada kode kontrak di alamat toko (Base Sepolia)? Hasil "ada" disimpan, jadi hanya dicek sekali. */
  async isShopDeployed() {
    if (this._shopDeployed === this.shopAddress) return true;
    try {
      const code = await (await this._reader()).getCode(this.shopAddress);
      if (code && code !== '0x') { this._shopDeployed = this.shopAddress; return true; }
      return false;
    } catch (err) {
      console.warn('[web3] could not check the shop contract:', err);
      return true; // RPC bermasalah: biarkan transaksi yang menentukan
    }
  }

  /**
   * Disconnect dari tombol wallet: cabut izin situs di MetaMask (wallet_revokePermissions, MetaMask 11+) supaya
   * benar-benar terlepas, dan catat supaya game tidak menyambung ulang sendiri saat dibuka lagi.
   */
  async disconnectWallet() {
    const ethereum = this.ethereum || this.pickEthereum();
    setDisconnected(true);
    this.disconnect();
    try {
      await ethereum?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] });
    } catch (err) {
      console.warn('[web3] wallet_revokePermissions not supported:', err); // tetap terlepas di game ini
    }
  }

  disconnect() {
    this.account = null;
    this.signer = null;
    this.shopContract = null;
    this.usdcContract = null;
    window.dispatchEvent(new CustomEvent('web3:disconnected'));
  }
}

export const web3Manager = new Web3Manager();
