package tj.smartmaktab.app;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

public final class UsbTetherDocSyncTest {
 private static void check(boolean condition,String message){if(!condition)throw new AssertionError(message);}

 public static void main(String[] args) throws Exception {
  check(UsbTetherDocSync.isPrivateIpv4("10.0.0.4"),"10/8 is private");
  check(UsbTetherDocSync.isPrivateIpv4("172.20.5.10"),"172.16/12 is private");
  check(UsbTetherDocSync.isPrivateIpv4("192.168.42.10"),"192.168/16 is private");
  check(!UsbTetherDocSync.isPrivateIpv4("8.8.8.8"),"public IPv4 is refused");
  check(!UsbTetherDocSync.isPrivateIpv4("169.254.1.2"),"link-local is refused");
  check(!UsbTetherDocSync.isPrivateIpv4("192.168.999.1"),"invalid octet is refused");
  check(!UsbTetherDocSync.isPrivateIpv4("010.0.0.4"),"ambiguous leading-zero octet is refused");
  boolean refused=false;
  try{UsbTetherDocSync.exchange("8.8.8.8",5555,"{}");}catch(IllegalArgumentException expected){refused=true;}
  check(refused,"production connector refuses non-private hosts before connecting");

  try(ServerSocket listener=new ServerSocket(0,1,java.net.InetAddress.getByName("127.0.0.1"))){
   final String[] received={null};
   Thread peer=new Thread(()->{
    try(Socket socket=listener.accept();BufferedReader reader=new BufferedReader(new InputStreamReader(socket.getInputStream(),StandardCharsets.UTF_8))){
     received[0]=reader.readLine();
     OutputStream out=socket.getOutputStream();out.write("{\"ok\":true,\"ciphertext\":\"opaque\"}\n".getBytes(StandardCharsets.UTF_8));out.flush();
    }catch(Exception error){throw new RuntimeException(error);}
   });
   peer.start();
   try(Socket socket=new Socket("127.0.0.1",listener.getLocalPort())){
    socket.setSoTimeout(5000);
    String response=UsbTetherDocSync.exchangeConnected(socket,"{\"format\":\"encrypted\"}");
    check(response.equals("{\"ok\":true,\"ciphertext\":\"opaque\"}"),"response frame is read without newline");
   }
   peer.join(5000);
   check(!peer.isAlive(),"transport thread completed");
   check("{\"format\":\"encrypted\"}".equals(received[0]),"one JSON line is sent");
  }
  System.out.println("USB tether document-sync transport tests passed");
 }
}
